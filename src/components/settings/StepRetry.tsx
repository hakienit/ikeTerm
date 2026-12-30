import { useRef } from "react";
import { PickSelect } from "@/components/PickSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { tr } from "@/lib/i18n";
import { DEFAULT_RETRY, MAX_EXTRA, MAX_WAIT, type Retry } from "@/lib/retry";

const note = "text-(length:--text-caption) text-muted-foreground";

/**
 * "Khi bước hỏng" of one step (17.9). `off`: why this machine's host takes no policy now; then, and in a stage that waits for a person,
 * a step that has one can only lose it, and a step with none shows nothing.
 */
export function StepRetry({
  n,
  retry,
  manual,
  off,
  onChange,
}: {
  n: number;
  retry?: Retry;
  manual: boolean;
  off?: string;
  onChange: (retry: Retry | undefined) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const fixed = manual || off !== undefined;
  if (fixed && !retry) return null;

  return (
    <div ref={box} role="group" aria-label={tr("Khi bước {n} hỏng", { n })} className="grid gap-1.5">
      {fixed ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 basis-40">{tr("Tự thử lại {count} lần nữa, chờ {wait} giây.", { count: retry!.extra, wait: retry!.wait })}</span>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                // the button goes with the whole group: the focus stays at the step
                box.current?.parentElement?.querySelector("textarea")?.focus();
                onChange(undefined);
              }}
            >
              {tr("Bỏ tự thử lại")}
            </Button>
          </div>
          {!manual && off !== undefined && <p className={note}>{tr(off)}</p>}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground">{tr("Khi bước hỏng")}</span>
            <Segmented
              label={tr("Khi bước hỏng")}
              value={retry ? "again" : "stop"}
              onChange={(v) => onChange(v === "again" ? { ...DEFAULT_RETRY } : undefined)}
              options={[
                ["stop", tr("Dừng lần chạy")],
                ["again", tr("Tự thử lại")],
              ]}
            />
          </div>
          {retry && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <PickSelect
                  label={tr("Số lần thử lại")}
                  className="w-36"
                  value={String(retry.extra)}
                  onChange={(v) => onChange({ ...retry, extra: Number(v) })}
                  options={[
                    // a number out of range came from a file: it stays in view, and the problem below says why
                    ...(retry.extra >= 1 && retry.extra <= MAX_EXTRA ? [] : [[String(retry.extra), "?"] as const]),
                    ...Array.from({ length: MAX_EXTRA }, (_, i) => [String(i + 1), tr("{count} lần nữa", { count: i + 1 })] as const),
                  ]}
                />
                <label className="flex items-center gap-1.5">
                  {tr("chờ")}
                  <Input
                    type="number"
                    min={0}
                    max={MAX_WAIT}
                    className="h-8 w-20"
                    aria-label={tr("Số giây chờ")}
                    // emptied stays empty, and is a problem until a number is there
                    value={retry.wait >= 0 ? retry.wait : ""}
                    onChange={(e) => onChange({ ...retry, wait: e.target.value === "" ? -1 : Number(e.target.value) })}
                  />
                  {tr("giây")}
                </label>
              </div>
              <p className={note}>
                {tr(
                  "Mỗi lần thử lại chạy lại cả bước với giới hạn như cũ, nên bước có thể tốn gấp {times}. Thư mục giữ nguyên như lần trước để lại. Khi bước hỏng, ikeTerm tắt agent và mọi chương trình nó mở ra rồi mới thử lại; việc agent đã giao cho chương trình chạy sẵn (máy chủ build, tmux, dịch vụ) thì không tính. Không chắc đã tắt hết thì không thử lại.",
                  { times: retry.extra + 1 },
                )}
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}
