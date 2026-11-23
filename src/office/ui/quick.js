/**
 * Quick Access (GDD v0.6 §10, master plan G3): from anywhere in the Office, one HUD chip opens ikeTerm's real
 * workspaces: the Terminal (Workspace Mode), the Agents view (Management Mode) or the Monitor panel, without walking
 * back to a desk.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupQuick(o) {
  const { $, tr } = o;
  const box = $("quickBox");
  box.innerHTML =
    `<h4>${tr("Truy cập nhanh")}</h4><div class="acts">` +
    [
      ["terminal", "Terminal"],
      ["agents", "Agents"],
      ["monitor", "Monitor"],
    ]
      .map(([k, label]) => `<button class="chip" data-quick="${k}">${label}</button>`)
      .join("") +
    `</div>`;
  const show = (open) => {
    box.hidden = !open;
    $("quick").setAttribute("aria-expanded", String(open));
  };
  $("quick").onclick = () => show(box.hidden);
  box.onclick = (e) => {
    const k = e.target.closest("[data-quick]")?.dataset.quick;
    if (!k) return;
    show(false);
    o.callbacks.quick?.(k);
  };
}
