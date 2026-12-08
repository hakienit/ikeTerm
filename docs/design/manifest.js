// The frames of the design canvas (IKE-238). Read by index.html and, as text, by scripts/design.mjs.
//
// FRAMES: [node id, module, name, flow page, flow ids the frame shows]. The node id is `<module>.<screen>[.<state>]`, never renamed
// and never reused. The file is frames/<id>.html, saved by e2e/capture-design-*.spec.ts from mock data only. A frame sits on the
// canvas in the row of its module, in the order of this list.
// NO_UI: [flow page, flow id, why the flow has no frame]. `npm run check` fails when a flow of a DONE module is in neither list.
const DONE = ["settings"];
const FRAMES = [
  ["agents.notes", "Agents", "Ghi chú", "agents-view", ["L6"]],

  ["settings.appearance", "Settings", "Giao diện", "settings", ["A1", "A2", "A3", "A4", "S3"]],
  ["settings.terminal", "Settings", "Terminal", "settings", ["B1", "B2"]],
  ["settings.notifications", "Settings", "Thông báo", "settings", ["C1", "C2", "C3"]],
  ["settings.shortcuts", "Settings", "Phím tắt", "settings", ["D1"]],
  ["settings.agent", "Settings", "Agent", "settings", ["E1", "E2", "E3", "E4", "E5"]],
  ["settings.agent.dirty", "Settings", "Agent, có thay đổi chưa lưu", "settings", ["S1", "S2"]],
  ["settings.accounts", "Settings", "Tài khoản", "settings", ["F1", "F2", "F3", "F4"]],
  ["settings.worktree", "Settings", "Worktree", "settings", ["G1", "G2", "G3", "G4", "G5"]],
  ["settings.presets", "Settings", "Preset", "settings", ["H1", "H2", "H3", "H4", "H5"]],
  ["settings.snippets", "Settings", "Prompt đã lưu", "settings", ["I1", "I2", "I3", "I4", "I5"]],
  ["settings.usage", "Settings", "Usage", "settings", ["K1", "K2", "K3", "K4"]],
  ["settings.about", "Settings", "Giới thiệu", "settings", ["J1", "J2"]],
  ["settings.search", "Settings", "Tìm cài đặt", "settings", ["S4"]],
  ["settings.update", "Settings", "Banner cập nhật", "settings", ["L2"]],
  ["settings.quick-actions", "Settings", "Thao tác nhanh", "settings", ["M5"]],
  ["settings.quick-actions.edit", "Settings", "Thao tác nhanh, chế độ sửa", "settings", ["M2", "M3", "M4"]],
  ["settings.quick-actions.add", "Settings", "Thao tác nhanh, thêm", "settings", ["M1"]],
];
const NO_UI = [["settings", "L1", "kiểm tra nền mỗi 6 giờ hoặc khi mở app, không có giao diện"]];
