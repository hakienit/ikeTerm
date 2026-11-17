import { useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ClipboardPaste, Copy, LoaderCircle, Sparkles, Square, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { tr } from "@/lib/i18n";
import { bracketedPaste } from "@/lib/paste";
import { toast } from "@/lib/toast";

type Props = {
  tabId: string;
  selection: string;
  cwd: string | null;
  question: string;
  onClose: () => void;
};

export function AskPanel({ tabId, selection, cwd, question: initial, onClose }: Props) {
  const [question, setQuestion] = useState(initial);
  const [answer, setAnswer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const jobId = useRef<string | null>(null);

  async function ask() {
    const id = crypto.randomUUID();
    jobId.current = id;
    setBusy(true);
    setAnswer(null);
    setError(null);
    try {
      setAnswer(await invoke<string>("ask_claude", { id, question, input: selection, cwd }));
    } catch (e) {
      setError(String(e));
    } finally {
      jobId.current = null;
      setBusy(false);
    }
  }

  function cancel() {
    if (jobId.current) invoke("cancel_claude", { id: jobId.current }).catch((e) => toast.error(String(e)));
  }

  function copy() {
    if (answer !== null)
      navigator.clipboard.writeText(answer).then(
        () => toast.success(tr("Đã chép câu trả lời.")),
        (e) => setError(String(e)),
      );
  }

  function insert() {
    if (answer === null) return;
    // Insert only. No Enter, so nothing runs until the user presses it.
    invoke("pty_write", { id: tabId, data: bracketedPaste(answer) }).catch((e) => setError(String(e)));
  }

  return (
    <section className="flex max-h-[45%] shrink-0 flex-col gap-4 overflow-y-auto border-t bg-card p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Sparkles className="size-4 text-muted-foreground" />
          {tr("Hỏi Claude")}
        </div>
        <Button variant="ghost" size="icon-xs" onClick={onClose} aria-label={tr("Đóng")}>
          <X />
        </Button>
      </div>
      <pre className="max-h-24 overflow-auto rounded-md bg-muted p-3 font-mono text-xs whitespace-pre-wrap">{selection}</pre>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void ask();
        }}
      >
        <Input value={question} onChange={(e) => setQuestion(e.target.value)} aria-label={tr("Câu hỏi")} />
        {busy ? (
          <Button type="button" variant="outline" onClick={cancel}>
            <Square data-icon="inline-start" />
            {tr("Hủy")}
          </Button>
        ) : (
          <Button type="submit">
            <Sparkles data-icon="inline-start" />
            {tr("Hỏi")}
          </Button>
        )}
      </form>
      {busy && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <LoaderCircle className="size-3.5 animate-spin" />
          {tr("Đang hỏi Claude…")}
        </p>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription className="whitespace-pre-wrap">{error}</AlertDescription>
        </Alert>
      )}
      {answer !== null && (
        <>
          <pre className="max-h-64 overflow-auto rounded-md bg-muted p-4 text-sm whitespace-pre-wrap">{answer}</pre>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={copy}>
              <Copy data-icon="inline-start" />
              Copy
            </Button>
            <Button variant="outline" size="sm" onClick={insert}>
              <ClipboardPaste data-icon="inline-start" />
              {tr("Chèn vào tab")}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
