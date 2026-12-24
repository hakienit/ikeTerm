import { useEffect, useRef, useState } from "react";
import { confirmDialog } from "@/components/ConfirmHost";
import { markRecordsTold } from "@/components/RecordsNotice";
import { SettingRow } from "@/components/settings/ui";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { oneLine } from "@/lib/home";
import { tr } from "@/lib/i18n";
import { refusal, visible } from "@/lib/transcript";
import { readKeep, writeKeep } from "@/lib/useTranscript";
import { LOCAL_HOST } from "@/lib/workflows";

/**
 * Whether a host keeps records of its runs (IKE-388). Key it by the host: an answer for one is never shown for another. The switch shows what the
 * host last answered, never what was pressed.
 */
export function RecordKeepRow({ hostId, hostName, unfenced }: { hostId: string; hostName: string; unfenced: boolean }) {
  /** Null before the host answered. */
  const [keep, setKeep] = useState<boolean | null>(null);
  /** A host from before records. */
  const [old, setOld] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What an "off" of this visit came to. */
  const [said, setSaid] = useState<"done" | "left" | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const wrote = useRef(false);
  /** Goes up on "Thử lại": the setting is read again. */
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    let live = true;
    readKeep(hostId).then(
      (k) => live && (setKeep(k.keep), setError(null)),
      (e) => {
        if (!live) return;
        const { code, message } = refusal(tr, e);
        if (code === "host_too_old") setOld(true);
        else setError(message);
      },
    );
    return () => void (live = false);
  }, [hostId, turn]);

  // a disabled control, or "Thử lại" that left, drops the focus: it goes to the switch
  useEffect(() => {
    if (busy || !wrote.current) return;
    wrote.current = false;
    if (document.activeElement === document.body) toggle.current?.focus();
  }, [busy, keep]);

  async function write(on: boolean) {
    wrote.current = true;
    setBusy(true);
    setError(null);
    setSaid(null);
    try {
      const a = on ? await writeKeep(hostId, true) : await writeKeep(hostId, false);
      setKeep(a.keep);
      if (!on && !a.keep) setSaid(a.left ? "left" : "done");
      if (hostId === LOCAL_HOST) markRecordsTold();
    } catch (e) {
      setError(refusal(tr, e).message);
      // the host may have done it: what it says now is what shows, and the refusal stays
      await readKeep(hostId).then(
        (k) => setKeep(k.keep),
        () => {},
      );
    }
    setBusy(false);
  }

  async function change(on: boolean) {
    if (on) return write(true);
    const ok = await confirmDialog(
      tr(
        "Tắt và xóa mọi bản ghi đang lưu trên {host}? Lần chạy đang đi cũng mất bản ghi. Bật lại không lấy lại được. Bản ghi riêng của Claude Code, kết quả cuối của lần chạy và bản sao lưu vẫn còn: nếu lộ khóa, hãy thay khóa ở nơi cấp.",
        { host: oneLine(visible(hostName)) },
      ),
      { kind: "warning", okLabel: tr("Tắt và xóa"), cancelLabel: tr("Không") },
    );
    if (ok) await write(false);
  }

  return (
    <SettingRow
      title={tr("Lưu bản ghi lần chạy")}
      htmlFor="record-keep"
      keywords="record transcript bản ghi lần chạy lưu xóa"
      description={
        old ? (
          <p>{tr("Host này chưa lưu bản ghi. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.")}</p>
        ) : (
          <>
            <p>
              {tr(
                "Khi bật, lời của agent, lệnh công cụ và kết quả được lưu trên host này, tối đa 30 ngày và 200 MiB. Bí mật ikeTerm biết hoặc nhận ra được lọc; mã nguồn thì không.",
              )}
            </p>
            {keep === null && !error && <p>{tr("Đang đọc…")}</p>}
            {unfenced && (
              <p data-testid="record-keep-open" className="text-state-waiting">
                {tr("Host này không có hàng rào: một lần chạy có thể đọc, sửa, xóa mọi bản ghi trên host.")}
              </p>
            )}
            {said && (
              <p role="status" data-testid="record-keep-said" className={said === "left" ? "text-state-waiting" : undefined}>
                {said === "left" ? tr("Đã tắt, nhưng chưa chắc mọi bản ghi đã bị xóa.") : tr("Đã tắt và xóa các bản ghi.")}
              </p>
            )}
            {error && (
              <p role="alert" data-testid="record-keep-error" className="break-words text-state-error">
                {error}
              </p>
            )}
          </>
        )
      }
    >
      <div className="flex items-center gap-2">
        {keep === false && (
          <Button type="button" size="xs" variant="outline" data-testid="record-keep-again" disabled={busy} onClick={() => void write(false)}>
            {tr("Xóa lại")}
          </Button>
        )}
        {/* no switch before the host answered: "off" would be an assumed value */}
        {keep === null && !old ? (
          error && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                wrote.current = true;
                setError(null);
                setTurn((t) => t + 1);
              }}
            >
              {tr("Thử lại")}
            </Button>
          )
        ) : (
          <Switch ref={toggle} id="record-keep" data-testid="record-keep" checked={!!keep} disabled={old || busy} onCheckedChange={(on) => void change(on)} />
        )}
      </div>
    </SettingRow>
  );
}
