// The words the Việc screens use for the codes of the host. Each value is a Vietnamese key of the English table; the component passes it through `tr`.
// A code the host sends that is not here is shown as it came (as text).
import { tr } from "@/lib/i18n";
import { wordOf, type ItemNeed, type ItemType } from "@/lib/viec";

/** The text of a code of the host in the language of the app: a code not in the table is shown as it came (as text). */
export const word = (map: Record<string, string>, code: string): string => tr(wordOf(map, code));

export const NEED_WORD: Record<ItemNeed, string> = {
  gate_pending: "Có gate chờ bạn duyệt",
  plan_proposed: "Có Plan chờ bạn duyệt",
  failed: "Lần chạy lỗi",
  waiting: "Agent đang chờ bạn",
};

export const TYPE_WORD: Record<ItemType, string> = {
  epic: "Epic",
  story: "Câu chuyện",
  task: "Tác vụ",
  bug: "Lỗi",
  research: "Nghiên cứu",
};

/** The state of a Lượt giao, of a lần chạy (`observed`), of a Plan, a step, a gate and a lần chạy quy trình, by the wire word. */
export const STATE_WORD: Record<string, string> = {
  new: "Chưa chạy",
  starting: "Đang khởi động",
  running: "Đang chạy",
  exited: "Đã kết thúc",
  lost: "Mất liên lạc",
  succeeded: "Xong",
  failed: "Hỏng",
  cancelled: "Đã hủy",
  limit_reached: "Chạm giới hạn",
  pending: "Chờ",
  skipped: "Đã bỏ qua",
  defects_left: "Còn lỗi",
  proposed: "Đề xuất",
  approved: "Đã duyệt",
  rejected: "Đã từ chối",
  done: "Xong",
  waiting: "Chờ bạn",
  idle: "Rảnh",
};

export const GATE_WORD: Record<string, string> = {
  before_run: "Cần bạn duyệt trước khi chạy",
  after_result: "Cần bạn xem kết quả",
  stage: "Cần bạn duyệt giai đoạn",
};
