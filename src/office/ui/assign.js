/**
 * The assign dialog: give a worktree's agent a task, planned first when asked.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupAssign(o) {
  Object.defineProperties(o, {
    openAssign: { get: () => openAssign, configurable: true },
  });
  const { $, PLAN_ASK, dropdown, tr } = o;
  const dlg = $("assignDlg");
  let aWt = null;
  // ikeTerm supports Claude Code only. Codex and Gemini stay off until the owner asks for them.
  const aAgent = dropdown($("aAgent"), "Agent", [{ items: [["claude", "Claude Code"]] }]);
  aAgent.value = "claude";
  $("assign").onclick = () => openAssign();
  /** `at`: the worktree ("<project>|<index>") to pick, as a free desk passes it. */
  function openAssign(from = null, prompt = "", at = null) {
    if (!o.projects.length) return;
    // Worktrees grouped by project; rebuilt on each open since the list changes.
    aWt = dropdown(
      $("aWt"),
      "Worktree",
      // from a free desk: only the worktrees of the room it stands in
      o.projects
        .filter((p) => !at || at.startsWith(p.name + "|"))
        .map((p) => ({ label: p.name, items: p.worktrees.map((w, i) => [`${p.name}|${i}`, w.name, w.branch]) })),
    );
    aWt.value = at ?? `${o.projects[0].name}|0`;
    if (from) {
      const pj = o.projects.find((p) => p.worktrees.some((w) => w.agents.includes(from)));
      if (pj) aWt.value = `${pj.name}|${pj.worktrees.findIndex((w) => w.agents.includes(from))}`;
    }
    $("aPrompt").value = prompt;
    dlg.showModal();
  }
  dlg.addEventListener("close", () => {
    if (dlg.returnValue !== "ok") return;
    let prompt = $("aPrompt").value.trim();
    // the GDD's delegated planning (v0.2 §5.1): the agent plans first and waits; the card then offers Approve / Reject
    if (prompt && $("aPlan").checked) prompt = `${tr(PLAN_ASK)}\n\n${prompt}`;
    if (aWt?.value) o.callbacks.assign(aWt.value, aAgent.value, prompt); // empty: only opens the agent there
  });
}
