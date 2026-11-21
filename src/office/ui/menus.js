import { resolveAmbience, AMBIENCE, weatherChoices } from "../ambience.js";
import { esc, store } from "../util.js";

/**
 * Menus: the HUD's dropdown (a listbox in the app's design system) and the current theme.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupMenus(o) {
  Object.defineProperties(o, {
    appThemeId: {
      get: () => appThemeId,
      set: (v) => {
        appThemeId = v;
      },
      configurable: true,
    },
    curTheme: { get: () => curTheme, configurable: true },
    dropdown: { get: () => dropdown, configurable: true },
  });
  const { $, AMB, AMB_NAME, APP, appTheme, applyAmbience, dropFly, offDoc, tr, uid } = o;
  // Theme ids: "app:<ikeTerm theme id>" or a themed set. In the app, "app" follows the current ikeTerm theme;
  // here a sub-list stands in for that setting.
  let appThemeId = o.options.appTheme;
  const curTheme = () => appTheme(APP[appThemeId] ? appThemeId : "midnight");
  // Listbox dropdown in the app's design system (stands in for DropdownMenu + RadioGroup in the React build).
  const CHECK =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  const CHEVRON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  function dropdown(el, name, groups) {
    o.root.querySelector(`#${el.id}-menu.dd-fly`)?.remove(); // built again while its menu was open outside it
    el.innerHTML = `<button type="button" class="dd-btn" aria-haspopup="listbox" aria-expanded="false"><span class="k">${esc(name)}</span><span class="v"></span>${CHEVRON}</button><div class="dd-menu" role="listbox" tabindex="-1" aria-label="${esc(name)}" hidden></div>`;
    const btn = el.firstChild,
      menu = el.lastChild,
      opts = [];
    menu.id = el.id + "-menu";
    groups.forEach((g, gi) => {
      if (gi) menu.append(Object.assign(document.createElement("div"), { className: "dd-sep", role: "separator" }));
      if (g.label) menu.append(Object.assign(document.createElement("div"), { className: "dd-label", textContent: g.label }));
      for (const [value, text, hint] of g.items) {
        const ob = document.createElement("div");
        ob.role = "option";
        ob.id = `${el.id}-${uid}-${opts.length}`;
        ob.dataset.value = value;
        ob.dataset.text = text;
        ob.innerHTML = `<span>${esc(text)}</span>${hint ? `<span class="hint">${esc(hint)}</span>` : ""}${CHECK}`; // branch and folder names are untrusted
        ob.onpointerenter = () => activate(ob);
        ob.onclick = () => {
          choose(value);
          close(true);
        };
        menu.append(ob);
        opts.push(ob);
      }
    });
    let value = null;
    const api = {
      onchange: null,
      get value() {
        return value;
      },
      set value(v) {
        value = v;
        const cur = opts.find((ob) => ob.dataset.value === v);
        btn.querySelector(".v").textContent = cur?.dataset.text ?? "";
        opts.forEach((ob) => ob.setAttribute("aria-selected", ob === cur));
      },
    };
    const choose = (v) => {
      if (v === value) return;
      api.value = v;
      api.onchange?.();
    };
    const activate = (ob) => {
      opts.forEach((x) => delete x.dataset.active);
      if (ob) {
        ob.dataset.active = "";
        menu.setAttribute("aria-activedescendant", ob.id);
        ob.scrollIntoView({ block: "nearest" });
      }
    };
    const open = () => {
      // A menu of the rail leaves the rail while it is open: WebKit clips a fixed child to the rail's scroll box once
      // the rail scrolls (a low window), so the menu opened and nobody saw it.
      if ($("hud").contains(el)) {
        menu.classList.add("dd-fly");
        o.root.querySelector("main").append(menu);
      }
      menu.hidden = false;
      dropFly(el, menu);
      btn.setAttribute("aria-expanded", "true");
      activate(opts.find((ob) => ob.dataset.value === value));
      menu.focus();
    };
    function close(focus) {
      menu.hidden = true;
      // back into its dropdown; a dropdown built again meanwhile (the ambience menus) has a new menu, so this one goes
      if (menu.parentNode !== el) {
        if (el.querySelector(".dd-menu")) menu.remove();
        else el.append(menu);
      }
      btn.setAttribute("aria-expanded", "false");
      if (focus) btn.focus();
    }
    btn.onclick = () => (menu.hidden ? open() : close());
    btn.onkeydown = (e) => {
      if (["ArrowDown", "ArrowUp"].includes(e.key)) {
        e.preventDefault();
        open();
      }
    };
    menu.onkeydown = (e) => {
      const i = opts.findIndex((ob) => "active" in ob.dataset);
      const go = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: opts.length - 1 }[e.key];
      if (go !== undefined) {
        e.preventDefault();
        activate(opts[(go + opts.length) % opts.length]);
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (opts[i]) choose(opts[i].dataset.value);
        close(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        close(true);
      } else if (e.key === "Tab") close(false);
    };
    if (el._outside) offDoc("pointerdown", el._outside);
    el._outside = (e) => {
      if (!el.contains(e.target) && !menu.contains(e.target)) close(false);
    };
    document.addEventListener("pointerdown", el._outside);
    return api;
  }
  // Ambience replaced the theme menu (spec section 8): the world follows ikeTerm's theme, the mood is the four menus below.
  try {
    Object.assign(AMB.pick, JSON.parse(store("office.ambience") ?? "{}"));
  } catch {}
  o.ambMenus = () => {
    const A = AMB.now ?? resolveAmbience(AMB.pick),
      auto = resolveAmbience({}),
      menu = (id, key, label, values) => {
        if (!values.includes(AMB.pick[key])) AMB.pick[key] = "auto";
        const dd = dropdown($(id), tr(label), [
          { items: [["auto", tr("Tự động"), tr(AMB_NAME[auto[key]])]] },
          { items: values.map((v) => [v, tr(AMB_NAME[v])]) },
        ]);
        dd.value = AMB.pick[key];
        dd.onchange = () => {
          AMB.pick[key] = dd.value;
          store("office.ambience", JSON.stringify(AMB.pick));
          applyAmbience();
          o.ambMenus(); // the weather menu offers snow only in winter
        };
      };
    menu("aSeason", "season", "Mùa", AMBIENCE.season);
    menu("aWeather", "weather", "Thời tiết", weatherChoices(A.season));
    menu("aTime", "time", "Giờ", AMBIENCE.time);
    menu("aFest", "festival", "Lễ hội", AMBIENCE.festival);
  };
}
