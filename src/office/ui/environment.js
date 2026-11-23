import { esc } from "../util.js";

/**
 * The Environment Discovery Center (GDD v0.6 §2.2, master plan G1): the user's real Claude setup (skills, agents, MCP
 * servers, hooks, plugins, instructions), read by the app's `claude_setup`, each item with its state. Read only:
 * nothing is imported or changed from here.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupEnvironment(o) {
  const { $, tr } = o;
  const KIND = [
    ["instructions", "Hướng dẫn"],
    ["skill", "Skills"],
    ["agent", "Agents"],
    ["mcp", "MCP"],
    ["hook", "Hooks"],
    ["plugin", "Plugins"],
    ["settings", "Cấu hình"],
  ];
  const STATE = { connected: "Đã kết nối", discovered: "Đã phát hiện", error: "Lỗi" };
  async function envShow() {
    const box = $("envBox");
    box.innerHTML = `<p>${tr("Đang tải…")}</p>`;
    const items = (await o.callbacks.setup?.().catch(() => null)) ?? [];
    if (box.hidden) return;
    const groups = KIND.map(([k, label]) => [label, items.filter((i) => i.kind === k)]).filter(([, l]) => l.length);
    box.innerHTML =
      `<h4>${tr("Môi trường phát triển")}</h4><p class="sub">${tr("Cấu hình Claude Code thật của bạn, chỉ đọc.")}</p>` +
      (groups.length
        ? groups
            .map(
              ([label, list]) =>
                `<h5>${tr(label)} · ${list.length}</h5>${
                  label === "MCP"
                    ? `<p class="sub">${tr("Đối tác công nghệ của công ty. Hợp tác trong game và quyền truy cập thật là hai lớp riêng: kết nối thật do Claude Code quản lý.")}</p>`
                    : ""
                }<ul class="env">${list
                  .map((i) => `<li data-state="${i.state}">${esc(i.name)}${i.detail ? ` <span class="sub">${esc(i.detail)}</span>` : ""} <span class="st">${tr(STATE[i.state] ?? i.state)}</span></li>`)
                  .join("")}</ul>`,
            )
            .join("")
        : `<p>${tr("Không tìm thấy cấu hình Claude Code.")}</p>`);
  }
  $("env").onclick = () => {
    const box = $("envBox");
    box.hidden = !box.hidden;
    $("env").setAttribute("aria-expanded", String(!box.hidden));
    if (!box.hidden) envShow();
  };
}
