import { store } from "../util.js";

/**
 * The music player: a YouTube embed with a playlist of links.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupMusic(o) {
  const { $, cleanups, onDoc, onWin, tr } = o;
  // Music: the official YouTube embed (youtube-nocookie). Its policy needs the player to stay visible (200 px tall), so
  // minimising keeps a small floating player (picture in picture) instead of hiding it; ✕ stops the music.
  // The app's Tauri CSP must allow frame-src https://www.youtube-nocookie.com and connect-src https://www.youtube.com.
  const player = $("player"),
    musicBtn = $("music"),
    ytUrl = $("ytUrl"),
    ytFrame = $("ytFrame"),
    ytMsg = $("ytMsg"),
    ytNow = $("ytNow");
  function ytEmbed(link, { mix = false, origin = location.origin } = {}) {
    let u;
    try {
      u = new URL(link.trim());
    } catch {
      return null;
    }
    if (!/(^|\.)youtube\.com$|^youtu\.be$/.test(u.hostname)) return null;
    const list = u.searchParams.get("list"),
      id = u.hostname === "youtu.be" ? u.pathname.slice(1) : u.pathname.startsWith("/shorts/") ? u.pathname.split("/")[2] : u.searchParams.get("v");
    if ((id && !/^[\w-]{6,20}$/.test(id)) || (list && !/^[\w-]{6,64}$/.test(list)) || (!id && !list)) return null;
    // enablejsapi lets the page hear when a video ends; a lone saved video plays as a YouTube Mix (RD<id>), so YouTube
    // keeps going with its own suggestions after it.
    const mixList = !list && mix && id ? "RD" + id : null;
    const q = new URLSearchParams({
      autoplay: "1",
      rel: "0",
      enablejsapi: "1",
      ...(list || mixList ? { list: list ?? mixList } : {}),
      ...(/^https?:/.test(origin) ? { origin } : {}),
    });
    return `https://www.youtube-nocookie.com/embed/${id ?? "videoseries"}?${q}`;
  }
  // Saved songs, newest first, 30 at most: { link, title }. Titles come from YouTube's oEmbed endpoint (no API key).
  // ponytail: localStorage here; the app keeps them in ~/.iketerm config and fetches titles from Rust, without CORS.
  const loadList = () => {
    try {
      return JSON.parse(store("office.musicList") ?? "[]").map((x) => (typeof x === "string" ? { link: x, title: "" } : x));
    } catch {
      return [];
    }
  };
  const saveList = (l) => store("office.musicList", JSON.stringify(l.slice(0, 30)));
  const fallbackTitle = (link) => {
    try {
      const u = new URL(link);
      return u.searchParams.get("list") ? "Playlist " + u.searchParams.get("list").slice(0, 10) : (u.searchParams.get("v") ?? u.pathname.slice(1));
    } catch {
      return link;
    }
  };
  async function fetchTitle(link) {
    try {
      const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(link)}`);
      if (r.ok) return (await r.json()).title || "";
    } catch {}
    return "";
  }
  let current = "";
  const tried = new Set();
  function renderList() {
    const items = loadList(),
      ul = $("ytList");
    ul.innerHTML = "";
    if (!items.length) ul.innerHTML = `<li class="empty">${tr("Chưa có bài nào")}</li>`;
    for (const x of items) {
      const li = document.createElement("li"),
        play = document.createElement("button"),
        del = document.createElement("button");
      li.setAttribute("aria-current", x.link === current);
      play.type = "button";
      play.className = "play";
      play.title = x.title || x.link;
      play.innerHTML = `<span class="t"></span><span class="s"></span>`;
      play.firstChild.textContent = x.title || fallbackTitle(x.link);
      play.lastChild.textContent = new URL(x.link).searchParams.get("list") ? "playlist" : "video";
      play.onclick = () => playMusic(x.link);
      del.type = "button";
      del.className = "del";
      del.textContent = "✕";
      del.setAttribute("aria-label", tr("Xoá khỏi danh sách") + ": " + (x.title || fallbackTitle(x.link)));
      del.onclick = () => {
        saveList(loadList().filter((y) => y.link !== x.link));
        renderList();
      };
      li.append(play, del);
      ul.append(li);
      if (!x.title && !tried.has(x.link)) {
        tried.add(x.link);
        fetchTitle(x.link).then((title) => {
          if (title) {
            saveList(loadList().map((y) => (y.link === x.link ? { ...y, title } : y)));
            renderList();
          }
        });
      }
    }
    const t = items.find((x) => x.link === current);
    ytNow.textContent = "♪ " + (current ? t?.title || fallbackTitle(current) : tr("Nhạc"));
    ytNow.title = ytNow.textContent;
  }
  const side = $("ytSide"),
    sideBtn = $("ytSideBtn");
  sideBtn.onclick = () => {
    side.hidden = !side.hidden;
    sideBtn.setAttribute("aria-expanded", !side.hidden);
    store("office.musicSide", side.hidden ? "off" : "on");
  };
  side.hidden = store("office.musicSide") === "off";
  sideBtn.setAttribute("aria-expanded", !side.hidden);
  /** What makes two links the same song: the video id and playlist id, whatever the URL form (youtu.be, shorts, watch). */
  const songKey = (link) => {
    try {
      const u = new URL(link.trim());
      const id = u.hostname === "youtu.be" ? u.pathname.slice(1) : u.pathname.startsWith("/shorts/") ? u.pathname.split("/")[2] : u.searchParams.get("v");
      return (id ?? "") + "|" + (u.searchParams.get("list") ?? "");
    } catch {
      return link;
    }
  };
  async function playMusic(link) {
    if (!ytEmbed(link)) {
      ytMsg.textContent = tr("Link YouTube không hợp lệ.");
      return;
    }
    ytMsg.textContent = "";
    // A link already saved plays that entry where it is in the list; a new link goes on top.
    const known = loadList().find((x) => songKey(x.link) === songKey(link));
    if (known) link = known.link;
    else saveList([{ link, title: "" }, ...loadList()]);
    current = link;
    store("office.music", link);
    ytUrl.value = "";
    showAdd(false);
    renderList();
    played.add(link);
    // The app page sends YouTube no Referer (Error 153), so the app hosts a page on http://127.0.0.1 that embeds the player.
    const host = await o.callbacks.playerOrigin?.().catch(() => null);
    const embed = ytEmbed(link, { mix: loadList().length === 1, origin: host ?? location.origin });
    const src = host ? `${host}/yt#${encodeURIComponent(embed)}` : embed;
    ytFrame.innerHTML = `<iframe id="of-ytIframe" src="${src}" title="YouTube" allow="autoplay; encrypted-media; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`;
    if (!known?.title) {
      const title = await fetchTitle(link);
      if (title) {
        saveList(loadList().map((x) => (x.link === link ? { ...x, title } : x)));
        renderList();
      }
    }
  }
  // ---- autoplay: when a video ends, the next saved song plays (or a random unplayed one when shuffle is on).
  // A YouTube playlist or Mix plays through on its own; only its end moves on. Uses the embed's postMessage events.
  const played = new Set();
  let shuffle = store("office.musicShuffle") === "on";
  const shBtn = $("ytShuffle");
  shBtn.setAttribute("aria-pressed", shuffle);
  shBtn.onclick = () => {
    shuffle = !shuffle;
    shBtn.setAttribute("aria-pressed", shuffle);
    store("office.musicShuffle", shuffle ? "on" : "off");
  };
  function nextSong() {
    const l = loadList();
    if (l.length < 2) return; // one song: its Mix carries on with YouTube's suggestions
    if (!shuffle) return step(-1);
    let pool = l.filter((x) => !played.has(x.link));
    if (!pool.length) {
      played.clear();
      played.add(current);
      pool = l.filter((x) => x.link !== current);
    }
    playMusic(pool[Math.floor(Math.random() * pool.length)].link);
  }
  onWin("message", (e) => {
    if (!/^https:\/\/www\.youtube(-nocookie)?\.com$|^http:\/\/127\.0\.0\.1:\d+$/.test(e.origin)) return;
    let d;
    try {
      d = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
    } catch {
      return;
    }
    const state = d?.event === "onStateChange" ? d.info : d?.event === "infoDelivery" ? d.info?.playerState : undefined;
    if (state !== 0) return; // 0 = ended
    const f = $("ytIframe"),
      u = f && new URL(f.src.includes("#") ? decodeURIComponent(new URL(f.src).hash.slice(1)) : f.src);
    // inside a playlist the player itself moves on; only the last item ending means the whole list is done
    if (u?.searchParams.get("list") && d.info?.playlistIndex !== undefined && d.info.playlistIndex < (d.info.playlist?.length ?? 0) - 1) return;
    nextSong();
  });
  // ask the embed to send its events once it has loaded
  $("ytFrame").addEventListener(
    "load",
    (e) => e.target.contentWindow?.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), "*"),
    true,
  );
  function step(d) {
    const l = loadList();
    if (!l.length) return;
    const i = l.findIndex((x) => x.link === current);
    playMusic(l[(i + d + l.length) % l.length].link);
  }
  $("ytPrev").onclick = () => step(1); // the list is newest first, so "previous" goes down the list
  $("ytNext").onclick = () => step(-1);
  function setMini(on) {
    player.classList.toggle("mini", on);
    keepPlayerIn();
    $("ytMin").innerHTML = on ? ICON_MAX : ICON_MIN;
    $("ytMin").title = tr(on ? "Mở rộng" : "Thu nhỏ");
    $("ytMin").setAttribute("aria-label", tr(on ? "Mở rộng" : "Thu nhỏ"));
  }
  $("ytMin").onclick = () => setMini(!player.classList.contains("mini"));
  musicBtn.onclick = () => {
    if (player.hidden) {
      // Opening the player resumes the last song played, else the first saved one; with nothing saved it asks for a link.
      player.hidden = false;
      setMini(false);
      renderList();
      const l = loadList(),
        last = store("office.music");
      if (!l.length) showAdd(true);
      else if (!current) playMusic(l.find((x) => x.link === last)?.link ?? l[0].link);
    } else setMini(!player.classList.contains("mini"));
    musicBtn.setAttribute("aria-expanded", !player.hidden);
  };
  // Enter in the link box plays it; the magnifier opens the box in the bar, Esc closes it.
  const ICON_MIN =
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/></svg>',
    ICON_MAX =
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2"/></svg>',
    ICON_X =
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
  const SEARCH_ICON =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
  const addBtn = $("ytAdd"),
    ytForm = $("ytForm");
  function showAdd(on) {
    ytForm.hidden = !on;
    addBtn.setAttribute("aria-expanded", on);
    addBtn.innerHTML = on ? ICON_X : SEARCH_ICON;
    if (on) ytUrl.focus();
  }
  addBtn.onclick = () => showAdd(ytForm.hidden);
  ytUrl.onkeydown = (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      showAdd(false);
      addBtn.focus();
    }
  };
  ytForm.onsubmit = (e) => {
    e.preventDefault();
    if (ytUrl.value.trim()) playMusic(ytUrl.value);
  };
  // Resize from the top-left corner (the panel is anchored bottom right): width 280 to 900 px, video height follows 16:9.
  {
    const grip = $("ytGrip"),
      mainEl = player.querySelector(".main");
    const apply = (w) => {
      w = Math.max(280, Math.min(900, w));
      mainEl.style.width = w + "px";
      player.style.setProperty("--yt-h", Math.max(200, Math.round(((w - 20) * 9) / 16)) + "px");
      return w;
    };
    const saved = +store("office.musicW");
    if (saved) apply(saved);
    let d = null;
    grip.addEventListener("pointerdown", (e) => {
      d = [e.clientX, mainEl.offsetWidth];
      grip.setPointerCapture(e.pointerId);
      e.stopPropagation();
    });
    grip.addEventListener("pointermove", (e) => {
      if (d) store("office.musicW", apply(d[1] + d[0] - e.clientX));
    });
    grip.addEventListener("pointerup", () => (d = null));
  }
  $("ytStop").onclick = () => {
    ytFrame.innerHTML = "";
    current = "";
    player.hidden = true;
    player.style.left = player.style.top = player.style.bottom = player.style.right = "";
    musicBtn.setAttribute("aria-expanded", false);
  };
  // A dragged player keeps its top and left, so a size change (mini, a smaller view) could push it past the edge.
  function keepPlayerIn() {
    if (!player.style.top || player.style.top === "auto") return;
    const m = player.parentElement;
    player.style.left = Math.max(0, Math.min(m.clientWidth - player.offsetWidth, player.offsetLeft)) + "px";
    player.style.top = Math.max(0, Math.min(m.clientHeight - player.offsetHeight, player.offsetTop)) + "px";
  }
  {
    const pro = new ResizeObserver(keepPlayerIn);
    pro.observe(player);
    pro.observe(player.parentElement);
    cleanups.push(() => pro.disconnect());
  }
  // drag the player by its bar
  {
    let d = null;
    const bar = $("ytBar");
    bar.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      const r = player.getBoundingClientRect(),
        m = player.parentElement.getBoundingClientRect();
      d = [e.clientX - r.left, e.clientY - r.top, m];
      bar.setPointerCapture(e.pointerId);
    });
    bar.addEventListener("pointermove", (e) => {
      if (!d) return;
      const [dx, dy, m] = d;
      player.style.left = Math.max(0, Math.min(m.width - player.offsetWidth, e.clientX - m.left - dx)) + "px";
      player.style.top = Math.max(0, Math.min(m.height - player.offsetHeight, e.clientY - m.top - dy)) + "px";
      player.style.bottom = player.style.right = "auto";
    });
    bar.addEventListener("pointerup", () => (d = null));
  }
  const help = $("help"),
    legend = $("legend");
  const showLegend = (on) => {
    legend.hidden = !on;
    help.setAttribute("aria-expanded", on);
  };
  help.onclick = () => showLegend(legend.hidden);
  const rail = $("hud");
  // ⌘K (Ctrl+K) shows the keys and the legend on the right; ⌘B (Ctrl+B) hides the menu on the left. The app leaves ⌘B
  // to the Office while it is open.
  onDoc("keydown", (e) => {
    if (!o.active || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k !== "k" && k !== "b") return;
    e.preventDefault();
    if (k === "k") showLegend(legend.hidden);
    else rail.hidden = !rail.hidden;
  });
}
