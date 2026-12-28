// Run: node --experimental-strip-types src/lib/automaticStop.check.ts
import {
  acceptedBy,
  SWEEP_LIMIT_MS,
  SWEEP_POLL_MS,
  sweepExpired,
  bannerLine,
  bannerShown,
  channelWord,
  localTime,
  residualShown,
  stoppedBySwitch,
  stoppedCount,
  stopShown,
  words,
  type AutomaticState,
} from "./automaticStop.ts";
import { translate } from "./translate.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const vi = (key: string, params?: Record<string, string | number>) => translate("vi", key, params);
const en = (key: string, params?: Record<string, string | number>) => translate("en", key, params);
const time = (iso: string) => `T(${iso})`;
const state = (o: Partial<AutomaticState> = {}): AutomaticState => ({
  stopped: true,
  ended: 0,
  failed: 0,
  sweeping: false,
  pausedLinked: 0,
  fenced: true,
  ...o,
});

// the banner and the stop button: a host with no switch (null) shows neither; a running one shows the button; a stopped one the banner
eq(bannerShown(null), false, "old host: no banner");
eq(bannerShown(undefined), false, "unread: no banner");
eq(bannerShown(state({ stopped: false })), false, "running: no banner");
eq(bannerShown(state()), true, "stopped: banner");
eq(stopShown(null), false, "old host: no stop button");
eq(stopShown(state({ stopped: false })), true, "running: stop button");
eq(stopShown(state()), false, "stopped: no stop button");

// the channel word
eq(channelWord("cli", vi), "dòng lệnh", "cli");
eq(channelWord("phone", vi), "điện thoại", "phone");
eq(channelWord("desktop", vi), "Desktop", "desktop");
eq(channelWord(undefined, vi), "dòng lệnh", "no channel");
eq(channelWord("robot", vi), "dòng lệnh", "unknown channel");
eq(channelWord("phone", en), "phone", "phone in English");

// the line under the title
const at = "2026-12-14T09:12:00Z";
eq(bannerLine(state({ since: at, channel: "cli", ended: 2 }), time, vi), `Từ T(${at}), qua dòng lệnh. Đã dừng 2 lần chạy hoặc kiểm tra.`, "counts");
eq(
  bannerLine(state({ since: at, channel: "phone", ended: 2, failed: 1 }), time, vi),
  `Từ T(${at}), qua điện thoại. Đã dừng 2 lần chạy hoặc kiểm tra, 1 lần không dừng được.`,
  "counts with failed",
);
eq(bannerLine(state({ since: at, channel: "cli", ended: 0 }), time, vi), `Từ T(${at}), qua dòng lệnh. Đã dừng 0 lần chạy hoặc kiểm tra.`, "none ended");
eq(
  bannerLine(state({ since: at, channel: "desktop", ended: 1, sweeping: true }), time, vi),
  `Từ T(${at}), qua Desktop. Đang dừng các lần chạy…`,
  "sweeping: no counts",
);
eq(bannerLine(state({ channel: "cli" }), time, vi), "Từ ?, qua dòng lệnh. Đã dừng 0 lần chạy hoặc kiểm tra.", "no time");
eq(bannerLine(state({ since: at, channel: "cli", ended: 1 }), time, en), `Since T(${at}), via command line. Ended 1 run or check.`, "English singular");
eq(
  bannerLine(state({ since: at, channel: "cli", ended: 3, failed: 2 }), time, en),
  `Since T(${at}), via command line. Ended 3 runs or checks, 2 could not be ended.`,
  "English plural",
);
eq(localTime("not a time"), "not a time", "a text that is no time stays");
eq(typeof localTime(at), "string", "a time is text");

// the residual text and the run line
eq(residualShown(null), false, "residual: host with no switch");
eq(residualShown(state({ fenced: true })), false, "residual: fenced host");
eq(residualShown(state({ fenced: false, stopped: false })), true, "residual: host that does not fence");
eq(stoppedBySwitch({ endReason: "stop" }), true, "stopped run");
eq(stoppedBySwitch({}), false, "run with no reason");
eq(stoppedBySwitch({ endReason: null }), false, "run with a null reason");
eq(stoppedBySwitch({ endReason: "other" }), false, "another reason");
eq(stoppedCount([{ endReason: "stop" }, {}, { endReason: "stop" }]), 2, "count of stopped runs");

// only a Desktop the host accepted
eq(acceptedBy("accepted"), true, "accepted");
for (const s of ["waiting", "failed", "nokey", "trusted", undefined, null]) eq(acceptedBy(s), false, `not accepted: ${s}`);

// the owner's words, the ones the PM approved
const w = words(vi);
eq(w.title, "Host đang dừng việc tự chạy", "title");
eq(w.rearm, "Bật lại việc tự chạy", "re-arm label");
eq(w.stop, "Dừng việc tự chạy", "stop label");
eq(w.rearmOk, "Bật lại", "re-arm confirm button");
eq(w.cancel, "Hủy", "cancel button");
eq(w.runLine, "bị công tắc dừng", "stopped run line");
eq(w.voidFence, "Quy tắc mất hiệu lực: host đã được rào, duyệt lại", "void sentence");
eq(w.residual.endsWith("Sau khi bật rào, xem lại mọi quy tắc đang bật."), true, "residual text ends as 3.10");
// the banner says what still runs and what a linked run does: it is not cancelled, it pauses, it goes on after re-arm, not after a host restart
eq(
  w.body.includes("lần chạy nối với một Việc không bị hủy, dừng ở ranh giới giai đoạn, chạy tiếp khi bật lại, trừ khi host khởi động lại."),
  true,
  "Việc runs pause",
);
// the stop's confirm is the spec's words
eq(
  w.stopText.endsWith("Lần chạy bạn tự bấm vẫn chạy. Lần chạy nối với một Việc không bị hủy, dừng ở ranh giới giai đoạn, chạy tiếp khi bật lại."),
  true,
  "stop confirm",
);
// the re-arm confirm names the paused linked runs, and leaves the clause out when there are none
eq(
  w.rearmText(0),
  "Host sẽ lại tự bắt đầu việc theo các quy tắc đã duyệt. Lần chạy đã bị dừng không tự chạy lại. Những thay đổi đã xếp hàng đề xuất không tự chạy; bạn duyệt từng cái.",
  "re-arm confirm, none paused",
);
eq(
  w.rearmText(2),
  "Host sẽ lại tự bắt đầu việc theo các quy tắc đã duyệt. Lần chạy đã bị dừng không tự chạy lại; 2 lần chạy nối với Việc đang chờ sẽ chạy tiếp. Những thay đổi đã xếp hàng đề xuất không tự chạy; bạn duyệt từng cái.",
  "re-arm confirm, 2 paused",
);
eq(words(en).rearmText(1).includes("1 run linked to a Task that is waiting will go on"), true, "English singular");
eq(words(en).rearmText(3).includes("3 runs linked to a Task that are waiting will go on"), true, "English plural");
// the one-second read stops after five minutes
eq(SWEEP_POLL_MS, 1000, "poll every second");
eq(sweepExpired(0, SWEEP_LIMIT_MS - 1), false, "not yet");
eq(sweepExpired(0, SWEEP_LIMIT_MS), true, "five minutes");
eq(words(vi).sweepLate, "host chưa báo xong việc dừng sau 5 phút", "late words");
eq(w.body.includes("lệnh lấy dữ liệu của monitor và push đã duyệt vẫn chạy"), true, "what still runs");
eq(w.body.includes("quy tắc của monitor, quy tắc cột, extension"), true, "the banner names column rules (V1-8, AC36)");
eq(w.stopText.includes("(quy tắc của monitor, quy tắc cột, extension,"), true, "the confirm names column rules (V1-8, AC36)");
eq(w.unreadable("x"), "Chưa đọc được trạng thái việc tự chạy: x", "read error line");
eq(words(en).stop, "Stop automatic work", "English stop label");
console.log("automaticStop ok");
