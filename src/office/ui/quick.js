import { ROLES, roleOf } from "../game/role.js";
import { store } from "../util.js";
/**
 * Quick Access (GDD v0.6 §10, master plan G3): from anywhere in the Office, one HUD chip opens ikeTerm's real
 * workspaces: the Terminal (Workspace Mode), the Agents view (Management Mode) or the Monitor panel, without walking
 * back to a desk.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupQuick(o) {
  const { $, tr } = o;
  const box = $("quickBox"),
    gear = $("gearBox");
  $("quickActs").innerHTML =
    [
      ["terminal", "Terminal"],
      ["agents", "Agents"],
      ["monitor", "Monitor"],
    ]
      .map(([k, label]) => `<button class="chip" data-quick="${k}">${label}</button>`)
      .join("");
  // the action bar's two menus (master plan H1): one open at a time, closed by Esc or a click elsewhere
  const show = (which) => {
    box.hidden = which !== "quick";
    gear.hidden = which !== "gear";
    $("quick").setAttribute("aria-expanded", String(which === "quick"));
    $("gear").setAttribute("aria-expanded", String(which === "gear"));
    $("player-card").setAttribute("aria-expanded", String(which === "gear"));
  };
  $("quick").onclick = () => show(box.hidden ? "quick" : null);
  $("gear").onclick = $("player-card").onclick = () => show(gear.hidden ? "gear" : null);
  box.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    show(null); // the panel it opens (organisation, shop, environment) takes over
    const k = b.dataset.quick;
    if (k) o.callbacks.quick?.(k);
  };
  o.onDoc("keydown", (e) => e.key === "Escape" && show(null));
  o.onDoc("pointerdown", (e) => {
    if (!e.target.closest?.("#of-quickBox, #of-gearBox, #of-quick, #of-gear, #of-player-card, .dd-menu, [role=listbox]")) show(null);
  });
  /** The player card: role and wallet (the wallet chip lives in it); the face comes with the character screen (H2). */
  o.hudCard = () => {
    $("pname").textContent = tr("Bạn");
    $("prole").textContent = ROLES[o.WK.role ?? roleOf(store)];
    $("face").textContent = (o.PEOPLE[o.WK.pm]?.[0] ?? "").startsWith("Nữ") ? "♀" : "♂";
  };
}
