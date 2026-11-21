import { esc } from "../util.js";

/**
 * The org chart (master plan C6, C11): departments are the projects, teams their worktrees, employees the agents.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupOrganisation(o) {
  Object.defineProperties(o, {
    ORG: {
      get: () => ORG,
      set: (v) => {
        ORG = v;
      },
      configurable: true,
    },
    orgShow: { get: () => orgShow, configurable: true },
  });
  const { $, tr } = o;
  // employees the agents; each employee's helpers are its subagents and background tasks. A view of what is live.
  var ORG = { data: null };
  const ST_WORD = { busy: "đang làm", idle: "rảnh", waiting: "chờ bạn", stuck: "kẹt", shell: "chạy lệnh nền" };
  /**
   * Each project's client (master plan C11, GDD v0.3 §10): the repo itself. Satisfaction starts at 70%, gains 5 for
   * each approved delivery and loses 10 for each incident (15 when critical) of the last 30 days, between 0 and 100%.
   */
  function satisfaction(room) {
    const since = Date.now() - 30 * 864e5,
      del = o.DELIV.filter((d) => d.room === room && d.at > since).length,
      inc = (o.INC ?? []).filter((x) => x.room === room && x.opened > since);
    return Math.max(0, Math.min(100, 70 + del * 5 - inc.reduce((k, x) => k + (x.severity === "critical" ? 15 : 10), 0)));
  }
  function orgShow() {
    const d = ORG.data,
      box = $("orgBox");
    if (!d) return void (box.innerHTML = `<p>${tr("Đang tải…")}</p>`);
    const n = d.projects.reduce((k, p) => k + p.worktrees.reduce((j, w) => j + w.agents.length, 0), 0);
    box.innerHTML =
      `<h4>${tr("Sơ đồ tổ chức")} · ${tr("{n} nhân viên", { n })}</h4><ol class="org">` +
      d.projects
        .map(
          (p) =>
            `<li><b>${esc(p.name)}</b> <span class="sub">${tr("phòng ban")} · ${tr("khách hàng hài lòng {n}%", { n: satisfaction(p.name) })}</span><ol>${p.worktrees
              .map(
                (w) =>
                  `<li>${esc(w.branch || w.name)} <span class="sub">${tr("nhóm")}</span><ol>${
                    w.agents
                      .map(
                        (a, i) =>
                          `<li>${esc(a.name)}${i === 0 ? ` <span class="sub">${tr("trưởng nhóm")}</span>` : ""} · ${tr(ST_WORD[a.status] ?? a.status)}${
                            a.subs?.length || a.tasks?.length ? ` · ${tr("{s} trợ lý", { s: (a.subs?.length ?? 0) + (a.tasks?.length ?? 0) })}` : ""
                          }</li>`,
                      )
                      .join("") || `<li class="sub">${tr("chưa có ai")}</li>`
                  }</ol></li>`,
              )
              .join("")}</ol></li>`,
        )
        .join("") +
      "</ol>";
  }
  $("org").onclick = () => {
    const box = $("orgBox");
    box.hidden = !box.hidden;
    $("org").setAttribute("aria-expanded", String(!box.hidden));
    if (!box.hidden) orgShow();
  };
}
