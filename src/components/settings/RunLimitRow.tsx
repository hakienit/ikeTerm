import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { SettingRow } from "@/components/settings/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { tr } from "@/lib/i18n";
import { fillPlaces, limitFrom, noPlaces, placeError, type Places } from "@/lib/places";
import { createFlights } from "@/lib/viecPoll";
import { LOCAL_HOST } from "@/lib/workflows";

/** One list read at a time for a host and a save: StrictMode's second effect shares it. */
const reads = createFlights<Places | null>();

/**
 * How many headless runs a host starts at once (V3-5). Key it by the host: what was typed for one never goes to another.
 * The host keeps the limit and the line; this only shows and sets it.
 */
export function RunLimitRow({ hostId }: { hostId: string }) {
  const at = hostId === LOCAL_HOST ? {} : { hostId };
  /** Undefined before the list was read; null on a host with no limit of runs. */
  const [places, setPlaces] = useState<Places | null>();
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Goes up after a save: the list is read again. */
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    let live = true;
    reads
      .run(hostId, turn, () => invoke<unknown>("host_place_list", at).then(fillPlaces, noPlaces))
      .then(
        (read) => {
          if (!live) return;
          setPlaces(read);
          setText(read?.limit === undefined ? "" : String(read.limit));
          setError(null);
          setSaving(false);
        },
        // `noPlaces` throws the host's words as text
        (words) => live && (setError(String(words)), setSaving(false)),
      );
    return () => void (live = false);
  }, [hostId, turn]); // eslint-disable-line react-hooks/exhaustive-deps

  const limit = limitFrom(text);
  const changed = !!places && limit !== undefined && limit !== (places.limit ?? null);
  async function save() {
    if (!changed || saving) return;
    setSaving(true);
    setError(null);
    try {
      // null is written out: it takes the limit away
      await invoke("host_place_limit", { ...at, limit });
      setTurn((t) => t + 1);
    } catch (e) {
      setError(placeError(e));
      setSaving(false);
    }
  }

  const title = tr("Số lần chạy không giao diện cùng lúc");
  const line =
    places === undefined
      ? error
        ? null
        : tr("Đang đọc…")
      : places === null
        ? tr("Host này chưa có giới hạn lần chạy. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.")
        : places.limit === undefined
          ? tr("Không giới hạn · đang chạy {going}", { going: places.going })
          : tr("Đang chạy {going}/{limit}", { going: places.going, limit: places.limit });
  const said = limit === undefined ? tr("Từ 1 đến 64") : error;

  return (
    <SettingRow
      title={title}
      description={
        <>
          <p>{tr("Lần chạy vượt giới hạn sẽ chờ chỗ. Terminal và tab Claude không tính. Hạ giới hạn không dừng lần chạy đang đi.")}</p>
          {line && <p data-testid="run-limit">{line}</p>}
          {said && (
            <p role="alert" data-testid="run-limit-error" className="break-words text-state-error">
              {said}
            </p>
          )}
        </>
      }
      htmlFor="run-limit"
      keywords="limit giới hạn lần chạy headless queue chờ chỗ"
    >
      <div className="flex items-center gap-2">
        <Input
          id="run-limit"
          data-testid="run-limit-input"
          size="sm"
          className="w-20"
          inputMode="numeric"
          disabled={!places || saving}
          aria-invalid={limit === undefined}
          value={text}
          onChange={(e) => (setText(e.target.value), setError(null))}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            void save();
          }}
        />
        <Button type="button" size="sm" variant="outline" data-testid="run-limit-save" disabled={!changed || saving} onClick={() => void save()}>
          {tr("Lưu")}
        </Button>
      </div>
    </SettingRow>
  );
}
