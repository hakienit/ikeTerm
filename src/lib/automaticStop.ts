// The kill switch of a host as the Desktop reads it (V1-7, docs/v1-7-kill-switch-spec.md 3.10 and 12.12). Pure: the Tauri calls are in
// `hostMonitors.ts` and the banner. Run `node --experimental-strip-types src/lib/automaticStop.check.ts`.

/** What `automatic_get` answers. `channel` is never a device id. `null` from `automatic_get` is a host before the switch. */
export type AutomaticState = {
  stopped: boolean;
  /** ISO time of the first stop of this stopped period. */
  since?: string;
  channel?: "cli" | "phone" | "desktop";
  /** Runs the stops of this period ended, and runs they could not end. */
  ended: number;
  failed: number;
  /** A sweep still ends runs: the counts are not final. */
  sweeping: boolean;
  /** Runs linked to a Việc that the stop paused at a stage boundary; a re-arm lets them go on. */
  pausedLinked: number;
  /** The host fences its runs now. */
  fenced: boolean;
};

/** What `automatic_stop` answers: the state, and the runs this call's sweep is still ending. */
export type AutomaticStopOk = { state: AutomaticState; ending: number };

/** What one host's read says: still reading, the host could not be asked, or its answer (`null`: a host that has no switch). */
export type AutomaticView = { phase: "loading" } | { phase: "error"; error: string } | { phase: "ready"; state: AutomaticState | null };

/** The translator, named `tr` so that the literals below are found by the i18n check. */
export type Tr = (key: string, params?: Record<string, string | number>) => string;

/** The banner shows only for a host that has the switch and reports it stopped. */
export const bannerShown = (s: AutomaticState | null | undefined): boolean => s?.stopped === true;

/** The stop button shows for a host that has the switch and reports it running. */
export const stopShown = (s: AutomaticState | null | undefined): boolean => !!s && !s.stopped;

/** A stop typed at the host's own command line is the usual one, so any word the Desktop does not know reads as it. */
export function channelWord(c: string | undefined, tr: Tr): string {
  if (c === "phone") return tr("điện thoại");
  if (c === "desktop") return tr("Desktop");
  return tr("dòng lệnh");
}

/** A local day and time, as the owner reads the clock; a text that is no time stays as it came. */
export function localTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/** "Từ {when}, qua {channel}. Đã dừng {n} lần chạy hoặc kiểm tra{, {k} lần không dừng được}.", or the words of a sweep that still goes on. */
export function bannerLine(s: AutomaticState, time: (iso: string) => string, tr: Tr): string {
  const head = tr("Từ {when}, qua {channel}.", { when: s.since ? time(s.since) : "?", channel: channelWord(s.channel, tr) });
  if (s.sweeping) return `${head} ${tr("Đang dừng các lần chạy…")}`;
  const ended = tr("Đã dừng {count} lần chạy hoặc kiểm tra", { count: s.ended });
  const failed = s.failed > 0 ? `, ${tr("{count} lần không dừng được", { count: s.failed })}` : "";
  return `${head} ${ended}${failed}.`;
}

/** The residual-risk text of a rule row shows while the host reports it does not fence its runs. Nothing for a host with no switch. */
export const residualShown = (s: AutomaticState | null | undefined): boolean => !!s && !s.fenced;

/** A run the host ended by the switch: its row says so under the state `cancelled`. */
export const stoppedBySwitch = (run: { endReason?: string | null }): boolean => run.endReason === "stop";

/** How many runs the stop ended: a new one is the cue to read the switch again (a stop typed in a terminal fires no window focus). */
export const stoppedCount = (runs: { endReason?: string | null }[]): number => runs.filter(stoppedBySwitch).length;

/** Only a Desktop the host says it accepted may stop or re-arm. `trusted`, an unknown state and no read at all are not it. */
export const acceptedBy = (state: string | undefined | null): boolean => state === "accepted";

/** The one-second read while the host sweeps, and how long it goes on before the banner gives up and says so. */
export const SWEEP_POLL_MS = 1000;
export const SWEEP_LIMIT_MS = 5 * 60 * 1000;
export const sweepExpired = (sinceMs: number, nowMs: number): boolean => nowMs - sinceMs >= SWEEP_LIMIT_MS;

/** The words of the surfaces, kept here so that one check holds them and the preview. */
export function words(tr: Tr) {
  return {
    title: tr("Host đang dừng việc tự chạy"),
    body: tr(
      "Host này không tự bắt đầu việc gì: quy tắc của monitor, quy tắc cột, extension, duyệt từ điện thoại hoặc Discord và bot hỏi đáp đều bị chặn. Việc bạn tự bấm ở máy tính vẫn chạy; lệnh lấy dữ liệu của monitor và push đã duyệt vẫn chạy; lần chạy nối với một Việc không bị hủy, dừng ở ranh giới giai đoạn, chạy tiếp khi bật lại, trừ khi host khởi động lại.",
    ),
    rearm: tr("Bật lại việc tự chạy"),
    /** The re-arm's confirm; the clause about paused linked runs is left out when there are none. */
    rearmText: (pausedLinked: number) =>
      pausedLinked > 0
        ? tr(
            "Host sẽ lại tự bắt đầu việc theo các quy tắc đã duyệt. Lần chạy đã bị dừng không tự chạy lại; {count} lần chạy nối với Việc đang chờ sẽ chạy tiếp. Những thay đổi đã xếp hàng đề xuất không tự chạy; bạn duyệt từng cái.",
            { count: pausedLinked },
          )
        : tr(
            "Host sẽ lại tự bắt đầu việc theo các quy tắc đã duyệt. Lần chạy đã bị dừng không tự chạy lại. Những thay đổi đã xếp hàng đề xuất không tự chạy; bạn duyệt từng cái.",
          ),
    rearmOk: tr("Bật lại"),
    stop: tr("Dừng việc tự chạy"),
    stopText: tr(
      "Host sẽ dừng mọi việc tự chạy (quy tắc của monitor, quy tắc cột, extension, duyệt từ điện thoại hoặc Discord, bot hỏi đáp) và dừng các lần chạy chúng đã bắt đầu. Lần chạy bạn tự bấm vẫn chạy. Lần chạy nối với một Việc không bị hủy, dừng ở ranh giới giai đoạn, chạy tiếp khi bật lại.",
    ),
    stopOk: tr("Dừng"),
    cancel: tr("Hủy"),
    sweepLate: tr("host chưa báo xong việc dừng sau 5 phút"),
    unreadable: (why: string) => tr("Chưa đọc được trạng thái việc tự chạy: {why}", { why }),
    voidFence: tr("Quy tắc mất hiệu lực: host đã được rào, duyệt lại"),
    residual: tr(
      "Khi host không rào được lần chạy, một lần chạy có thể sửa tệp của chính host, tự đặt một quy tắc đã duyệt, bỏ trạng thái dừng rồi bật sandbox. Host không phân biệt được việc đó với bạn. Công tắc dừng và việc hủy hiệu lực chỉ bảo vệ host đã được rào từ đầu. Sau khi bật rào, xem lại mọi quy tắc đang bật.",
    ),
    runLine: tr("bị công tắc dừng"),
  };
}
