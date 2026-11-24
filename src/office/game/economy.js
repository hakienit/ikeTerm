import * as THREE from "three";
import { esc, store } from "../util.js";

/**
 * The economy (master plan C1, C2, D4): the money chip on the HUD, the wallet and the decoration shop.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupEconomy(o) {
  Object.defineProperties(o, {
    decorPlace: { get: () => decorPlace, configurable: true },
    decorPick: { get: () => decorPick, configurable: true },
    decorDrop: { get: () => decorDrop, configurable: true },
    decorStep: { get: () => decorStep, configurable: true },
    decorTurn: { get: () => decorTurn, configurable: true },
    carrying: { get: () => carrying, configurable: true },
    setEarnings: { get: () => setEarnings, configurable: true },
  });
  const { $, G, M, WK, applyLocks, cleanups, every, glow, invalidate, realPlant, realShelf, showMissions, tex, toon, tr } = o;
  // The wallet is the virtual profit (revenue − AI cost, C1–C2) less what the shop has taken. Each item has fixed spots
  // in the map (its layout's `decor`), appears there once bought, and is kept in localStorage "office.shop".
  // ponytail: no selling back; add it if a player asks to rearrange.
  var SHOP = [
    ["plants", "Cây lớn hai bên cửa", 2_000, ["plantDoorL", "plantDoorR"]],
    ["rug", "Thảm sảnh", 3_000, ["lobbyRug"]],
    ["deskPlants", "Cây cuối lối đi", 4_000, ["plantDepL", "plantDepR"]],
    ["art", "Tranh tường", 5_000, ["art"]],
    ["neon", "Biển neon", 6_000, ["neon"]],
    ["shelf", "Kệ sách phòng CEO", 7_000, ["shelf"]],
    ["coffee", "Máy pha cà phê xịn", 8_000, ["coffee"]],
    ["globe", "Quả địa cầu cổ", 10_000, ["globe"]],
    ["arcade", "Máy arcade", 12_000, ["arcade"]],
    ["aquarium", "Bể cá", 15_000, ["aquarium"]],
  ];
  function shopOwned() {
    try {
      return JSON.parse(store("office.shop") ?? "[]");
    } catch {
      return [];
    }
  }
  /** The wallet: virtual profit less what was spent; null without revenue data. */
  function wallet() {
    return o.EARN ? o.EARN.profit - SHOP.filter(([id]) => shopOwned().includes(id)).reduce((a, it) => a + it[2], 0) : null;
  }
  function usd(n) {
    return (n < 0 ? "−" : "") + "$" + Math.abs(n).toLocaleString("en-US");
  }
  /** One decoration, built in code; stands on the floor at the origin facing +z. */
  function decorMake(id) {
    const g = new THREE.Group(),
      add = (...ob) => g.add(...ob);
    if (id === "plants" || id === "deskPlants") {
      const p = realPlant();
      p.scale.setScalar(1.9);
      add(p);
    } else if (id === "rug") {
      const m = toon(0xffffff, {
        map: tex(256, 160, (c, w, h) => {
          c.fillStyle = "#7a2f3a";
          c.fillRect(0, 0, w, h);
          c.strokeStyle = "#e3c58a";
          c.lineWidth = 6;
          c.strokeRect(12, 12, w - 24, h - 24);
          c.fillStyle = "#2f4a6a";
          c.fillRect(40, 40, w - 80, h - 80);
          c.strokeRect(56, 56, w - 112, h - 112);
        }),
      });
      add(M(G.plane, m, [0, 0.014, 0], [4.2, 2.6, 1], [-Math.PI / 2, 0, 0]));
    } else if (id === "art") {
      const m = new THREE.MeshBasicMaterial({
        map: tex(240, 160, (c, w, h) => {
          const gr = c.createLinearGradient(0, 0, w, h);
          gr.addColorStop(0, "#f2b880");
          gr.addColorStop(1, "#5a7db8");
          c.fillStyle = gr;
          c.fillRect(0, 0, w, h);
          for (const [x, y, r, col] of [
            [70, 70, 40, "#e5669a"],
            [150, 95, 55, "#2bb7a3"],
            [190, 40, 22, "#f5d76e"],
          ]) {
            c.fillStyle = col;
            c.beginPath();
            c.arc(x, y, r, 0, 7);
            c.fill();
          }
        }),
      });
      add(M(G.box, toon(0x2b2018), [0, 1.8, 0.03], [2.4, 1.65, 0.06]), M(G.plane, m, [0, 1.8, 0.07], [2.2, 1.45, 1]));
    } else if (id === "neon") {
      const m = new THREE.MeshBasicMaterial({
        transparent: true,
        map: tex(256, 96, (c, w, h) => {
          c.font = `800 64px "${o.FONT}", sans-serif`;
          c.textAlign = "center";
          c.shadowColor = "#ff4fd8";
          c.shadowBlur = 16;
          c.fillStyle = "#ffd6f6";
          c.fillText("ship it", w / 2, h / 2 + 22);
        }),
      });
      add(M(G.plane, m, [0, 2.3, 0.05], [2.6, 0.98, 1]));
    } else if (id === "shelf") add(realShelf());
    else if (id === "coffee")
      add(
        M(G.box, toon(0x2b2b33), [0, 0.45, 0], [0.9, 0.9, 0.6], [0, 0, 0], 0.03),
        M(G.box, toon(0xb9bcc4), [0, 1.2, 0], [0.7, 0.6, 0.5], [0, 0, 0], 0.03),
        M(G.box, glow(0xff8a3a), [0.15, 1.35, 0.26], [0.12, 0.06, 0.01]),
        M(G.cyl, toon(0xf4f1ea), [-0.15, 0.98, 0.12], [0.06, 0.12, 0.06]),
      );
    else if (id === "globe")
      add(
        M(G.cyl, toon(0x6b4a33), [0, 0.45, 0], [0.08, 0.9, 0.08]),
        M(G.cyl, toon(0x6b4a33), [0, 0.03, 0], [0.35, 0.06, 0.35]),
        M(
          G.sph,
          toon(0xffffff, {
            map: tex(
              128,
              64,
              (c) => (
                (c.fillStyle = "#2f6fa8"),
                c.fillRect(0, 0, 128, 64),
                (c.fillStyle = "#c9b27a"),
                [
                  [20, 18, 22, 14],
                  [60, 22, 30, 18],
                  [92, 34, 18, 12],
                  [40, 40, 14, 10],
                ].forEach(([x, y, w, h]) => c.fillRect(x, y, w, h))
              ),
            ),
          }),
          [0, 1.15, 0],
          [0.32, 0.32, 0.32],
        ),
      );
    else if (id === "arcade")
      add(
        M(G.box, toon(0x1d1a3a), [0, 0.9, 0], [0.8, 1.8, 0.75], [0, 0, 0], 0.03),
        M(G.box, glow(0x5ad1ff), [0, 1.25, 0.38], [0.6, 0.45, 0.01]),
        M(G.box, glow(0xff4fd8), [0, 1.72, 0.38], [0.7, 0.14, 0.01]),
        M(G.box, toon(0x2b2b33), [0, 0.9, 0.42], [0.7, 0.08, 0.2]),
      );
    else if (id === "aquarium") {
      add(M(G.box, toon(0x2b2018), [0, 0.4, 0], [1.8, 0.8, 0.6], [0, 0, 0], 0.03));
      add(M(G.box, glow(0x4fb3d9, { transparent: true, opacity: 0.45, depthWrite: false }), [0, 1.2, 0], [1.7, 0.8, 0.5]));
      [0xf5a524, 0xe5669a, 0xf5d76e].forEach((c, k) => add(M(G.sph, glow(c), [-0.5 + k * 0.5, 1.1 + (k % 2) * 0.2, 0], [0.09, 0.05, 0.04])));
    }
    g.userData.decor = id;
    return g;
  }
  // Free decoration (master plan G5): what stands on the floor can be moved and turned anywhere. In walk view E near
  // it picks it up, it is carried 1.4 m in front of the player, R turns it, E puts it down. Where each spot's item was
  // put is kept in localStorage "office.decorAt" ({ spot: [x, z, turn] } in the world's own coordinates, per map).
  // Wall pieces (the picture, the neon sign) stay on their walls.
  const WALL = new Set(["art", "neon"]);
  function decorAt() {
    try {
      return JSON.parse(store(`office.decorAt.${WK.map}`) ?? "{}");
    } catch {
      return {};
    }
  }
  let carrying = null;
  const cv = new THREE.Vector3();
  /** Puts every owned decoration at its spots on the map being shown, or where the player moved it. */
  function decorPlace() {
    const spotsAt = WK.lay?.decor;
    if (!o.world || !spotsAt || !SHOP) return;
    o.world.children.filter((ob) => ob.userData.decor).forEach((ob) => o.world.remove(ob));
    o.pickable = o.pickable.filter((ob) => !ob.userData.decor);
    const moved = decorAt();
    for (const [id, name, , at] of SHOP)
      if (shopOwned().includes(id))
        for (const k of at) {
          const p = moved[k] ?? spotsAt[k];
          if (!p || k === carrying?.userData.at) continue; // the one in the player's hands stays there through a rebuild
          const ob = decorMake(id);
          ob.position.set(p[0], 0, p[1]);
          ob.rotation.y = p[2];
          ob.userData.at = k;
          o.world.add(ob);
          if (!WALL.has(id)) {
            ob.userData.spot = { name: tr("Nhấc {x} lên", { x: tr(name) }), act: "decor" };
            o.pickable.push(ob); // reachable with E, and never merged into the batches: it moves
          }
        }
    WK.dirty = true; // what was bought is solid
    invalidate();
  }
  function decorPick(ob) {
    if (carrying) return;
    carrying = ob;
    o.world.remove(ob);
    o.scene.add(ob);
    WK.dirty = true; // no longer in the way
    o.walkPrompt.innerHTML = `<kbd>F</kbd> ${tr("Đặt xuống")} · <kbd>R</kbd> ${tr("Xoay")}`;
    o.walkPrompt.style.display = "";
    decorStep();
  }
  /** Each walk frame while carrying: 1.4 m ahead of the player, on the floor they stand on. */
  function decorStep() {
    if (!carrying) return;
    carrying.position.set(WK.pos.x - Math.sin(WK.camYaw) * 1.4, WK.y, WK.pos.z - Math.cos(WK.camYaw) * 1.4);
    o.walkPrompt.style.display = "";
  }
  function decorTurn() {
    if (carrying) carrying.rotation.y += Math.PI / 4;
  }
  function decorDrop() {
    const ob = carrying;
    if (!ob) return;
    carrying = null;
    o.scene.remove(ob);
    o.world.updateMatrixWorld(true);
    o.world.worldToLocal(cv.copy(ob.position));
    ob.position.set(cv.x, 0, cv.z);
    o.world.add(ob);
    if (!o.pickable.includes(ob)) o.pickable.push(ob);
    const r = (v) => Math.round(v * 100) / 100,
      moved = decorAt();
    moved[ob.userData.at] = [r(cv.x), r(cv.z), r(ob.rotation.y)];
    store(`office.decorAt.${WK.map}`, JSON.stringify(moved));
    o.walkPrompt.dataset.for = "";
    WK.dirty = true;
    invalidate();
  }
  function showShop() {
    const box = $("shopBox"),
      w = wallet(),
      own = shopOwned();
    if (box.hidden) return;
    box.innerHTML =
      `<h4>${tr("Shop nội thất")}</h4><p class="hint">${
        w === null
          ? tr("Chưa có dữ liệu doanh thu: ví mở khi doanh thu ảo đọc xong.")
          : tr("Ví {w}: lãi ảo trừ những gì đã mua. Không phải tiền thật.", { w: usd(w) })
      }</p><ol>` +
      SHOP.map(([id, name, price]) => {
        const has = own.includes(id),
          can = w !== null && w >= price;
        return `<li><b>${esc(tr(name))}</b> · ${usd(price)} <button class="chip" data-buy="${id}" ${has || !can ? "disabled" : ""}>${tr(has ? "Đã có" : "Mua")}</button></li>`;
      }).join("") +
      "</ol>";
    for (const b of box.querySelectorAll("[data-buy]"))
      b.onclick = () => {
        const it = SHOP.find(([id]) => id === b.dataset.buy);
        if (!it || shopOwned().includes(it[0]) || (wallet() ?? -1) < it[2]) return;
        store("office.shop", JSON.stringify([...shopOwned(), it[0]]));
        decorPlace();
        setEarnings(o.EARN);
        showShop();
      };
  }
  $("shop").onclick = () => {
    const box = $("shopBox");
    box.hidden = !box.hidden;
    $("shop").setAttribute("aria-expanded", String(!box.hidden));
    showShop();
  };
  $("missions").onclick = () => {
    const box = $("missionBox");
    box.hidden = !box.hidden;
    $("missions").setAttribute("aria-expanded", String(!box.hidden));
    showMissions();
  };
  addEventListener("office-delivery", () => showMissions());
  cleanups.push(() => removeEventListener("office-delivery", showMissions));
  // the date and time on the HUD: the GDD's game calendar is the real one (deadlines, contracts and runs share it)
  const clock = () =>
    ($("clock").textContent = new Date().toLocaleString(o.LANG === "en" ? "en-GB" : "vi-VN", {
      weekday: "short",
      day: "numeric",
      month: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }));
  clock();
  every(clock, 30_000);
  every(() => showMissions(), 10_000);
  /** The HUD's revenue chip (src/lib/ledger.ts): null hides it. */
  function setEarnings(e) {
    o.EARN = e;
    applyLocks();
    showMissions();
    o.walkMapChips?.(); // the map menu shows which offices are open
    const el = $("money");
    el.hidden = !e;
    if (!e) return;
    const fmt = (n) => "$" + n.toLocaleString("en-US"),
      r = e.rates;
    el.textContent = `${tr("Doanh thu ảo")} ${fmt(e.total)} · ${tr("Lãi")} ${e.profit < 0 ? "−" : ""}${fmt(Math.abs(e.profit))} · ${tr("Ví")} ${usd(wallet())}`;
    showShop();
    el.title =
      tr("Doanh thu ảo (không phải tiền thật), từ việc agent làm thật: {commits} commit × {c} · {prs} PR/MR mở × {p} · {merged} đã merge × {m}", {
        commits: e.commits,
        c: fmt(r.commit),
        prs: e.prs,
        p: fmt(r.pr),
        merged: e.merged,
        m: fmt(r.merged),
      }) +
      "\n" +
      tr("Chi phí AI {cost}: quy ước của game theo token thật đã dùng ({out} token ra). Lãi = doanh thu − chi phí.", {
        cost: fmt(e.cost),
        out: e.tokens.output.toLocaleString("en-US"),
      });
  }
}
