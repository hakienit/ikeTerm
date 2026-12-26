import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import "@xterm/xterm/css/xterm.css";
import { terminalTrace } from "../lib/stackTrace";
import { fontSize, hosts, terminalFont, isDragging, pictures, searches, terminals } from "../lib/terminals";
import { terminalSeeThrough, terminalTheme } from "../lib/themes";
import { shellQuote } from "../lib/shellQuote";
import { tr } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { fileLinks, linkAt } from "@/lib/fileLinks";
import { OpenWithMenu, type OpenTarget } from "@/components/OpenWithMenu";
import { saveClipboardImage } from "@/lib/paste";
import type { Notice } from "@/lib/termImages";
import { PictureOverlay } from "@/components/PictureOverlay";
import { TerminalPictureView } from "@/components/PictureView";
import { markAnswer, termFeed, type Piece } from "@/lib/termFeed";
import { TerminalImages, type Strip, type ViewItem } from "@/components/terminalPictures";

const isMac = navigator.platform.startsWith("Mac");

/** Saves a pasted image to a file and pastes its path, since Claude Code reads images by path. The picture is drawn in the strip after that. */
async function pasteImage(term: Terminal, pics: TerminalImages, file: File) {
  const { path, bytes } = await saveClipboardImage(file);
  term.paste(shellQuote(path, !isMac) + " ");
  void pics.paste(bytes, file.type).catch(() => {});
}

/** Line spacing of every terminal: 1 is the font's own, 1.25 leaves room between a prompt and its answer. */
const LINE_HEIGHT = 1;

/**
 * What xterm.js and its picture addon send through `onData` with no key typed: mouse tracking, focus, device attributes and status, cursor position
 * (never `1;2R` to `1;16R`, which F3 with a modifier sends), modes, window sizes, picture limits, colours and settings.
 */
// oxlint-disable-next-line no-control-regex -- every report starts with ESC
const REPORT = /^\x1b(\[([IO]|0n|<\d+;\d+;\d+[Mm]|[?>][\d;]*c|\??[\d;]+\$y|\?\d+;\d+R|(?!1;([2-9]|1[0-6])R)\d+;\d+R|[468];\d+;\d+t|\?[\d;]+S)|[\]P].*\x1b\\)$/;

type Props = {
  /** The terminal already exists in the ikeTerm host: attach to it (its output so far comes first) instead of starting one. */
  host?: "live" | "ended";
  id: string;
  command: string[];
  cwd: string | null;
  /** The folder the tab's shell is in now (it may have cd'd), for file paths in its output. Falls back to `cwd`. */
  liveCwd?: string | null;
  /** The repo's primary worktree: a Claude tab there may not move its branch. */
  primary?: string | null;
  /** CLAUDE_CONFIG_DIR of the Claude account the tab runs with. Null is the system account. */
  configDir?: string | null;
  active: boolean;
  onSpawn: (pid: number | null) => void;
  /** The process ended, or could not start. */
  /** `failed`: the process never started. */
  onExit: (failed?: boolean) => void;
  /** The host is stopping the terminal (true) until it confirms the process ended. */
  onStopping?: (on: boolean) => void;
  /** Stack trace near the bottom of a Shell tab's output, or null when there is none. */
  onTrace: (trace: string | null) => void;
  /** Topic of a Claude tab's conversation, taken from the terminal title. */
  onTopic: (topic: string | null) => void;
};

export function TerminalView({
  id,
  host: existing,
  command,
  cwd,
  liveCwd = null,
  primary = null,
  configDir = null,
  active,
  onSpawn,
  onExit,
  onStopping,
  onTrace,
  onTopic,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const openViewRef = useRef<((target: "newest" | { pasted: number } | { at: number }, opener: HTMLElement | null) => void) | null>(null);
  const [openAt, setOpenAt] = useState<OpenTarget | null>(null);
  const picsRef = useRef<TerminalImages | null>(null);
  const hideRef = useRef<HTMLButtonElement>(null);
  const [strip, setStrip] = useState<Strip | null>(null);
  /** The larger view: the pictures it can move between, the one it opens on, and what gets the focus back. */
  const [view, setView] = useState<{ items: ViewItem[]; start: number; opener: HTMLElement | null } | null>(null);
  const base = useRef<string | null>(null);
  base.current = liveCwd ?? cwd;

  useEffect(() => {
    const host = hostRef.current!;
    // A click (with Cmd/Ctrl or without) or a right click on a link offers where to open it. A drag that selects text
    // and ends on a link opens nothing.
    let shown = false; // xterm took this click as a link
    const show = (e: MouseEvent, text: string, url: boolean) => {
      shown = true;
      setOpenAt({ text, base: base.current, x: e.clientX, y: e.clientY, url });
    };
    const offer = (e: MouseEvent, text: string, url: boolean) => {
      if (!term.hasSelection()) show(e, text, url);
    };
    // the link under the mouse, for a right click: xterm tells when the mouse enters and leaves one
    let hovered: { text: string; url: boolean } | null = null;
    const enter = (text: string, url: boolean) => () => (hovered = { text, url });
    const leave = () => (hovered = null);
    const osc8 = (uri: string): [string, boolean] => (uri.startsWith("file://") ? [decodeURIComponent(new URL(uri).pathname), false] : [uri, true]);
    const term = new Terminal({
      // OSC 8 links (Claude Code prints its links so): the same menu, instead of xterm's own "navigate?" confirm.
      // A file:// link is a file.
      linkHandler: {
        activate: (e, uri) => offer(e, ...osc8(uri)),
        hover: (_e, uri) => enter(...osc8(uri))(),
        leave,
      },
      fontFamily: terminalFont(),
      fontSize: fontSize(),
      // Extra space between lines, so a prompt and its answer do not run together. Set in the terminal, not in CSS.
      lineHeight: LINE_HEIGHT,
      theme: terminalTheme(),
      allowTransparency: terminalSeeThrough(),
      cursorBlink: true,
      scrollback: 10000,
      // Its own object: the core's default one is shared by every terminal, and a size report switched on there answers in all of them.
      windowOptions: {},
    });
    const pics = new TerminalImages(term, id, setStrip);
    picsRef.current = pics;
    /** Opens the larger view on the newest picture ("newest"), a pasted one by its place in the strip, or a program's. */
    const openView = (target: "newest" | { pasted: number } | { at: number }, opener: HTMLElement | null) => {
      const items = pics.viewItems();
      if (items.length === 0) {
        // No picture, but a text tile or a dropped-picture tile may be there: Tab stays in the terminal, so the key brings the focus to the strip.
        if (target === "newest" && ((pictures.get(id)?.pasted.length ?? 0) > 0 || pics.notices.length > 0)) hideRef.current?.focus();
        return;
      }
      let start = items.length - 1;
      if (target === "newest") {
        // pasted pictures come first when the strip has any
        for (let i = items.length - 1; i >= 0; i--)
          if (items[i].key.startsWith("p")) {
            start = i;
            break;
          }
      } else if ("pasted" in target) {
        const at = pictures.get(id)?.pasted[target.pasted]?.at ?? 0;
        start = 0;
        for (let i = 0; i < items.length; i++) if (items[i].at <= at) start = i;
      } else {
        const k = items.findIndex((x) => x.key === `g${target.at}`);
        if (k < 0) return; // the picture is gone: open nothing, not the newest
        start = k;
      }
      setView({ items, start, opener });
    };
    openViewRef.current = openView;
    termRef.current = term;
    terminals.set(id, term);
    hosts.set(id, host);
    const fit = new FitAddon();
    term.loadAddon(fit);
    const search = new SearchAddon();
    term.loadAddon(search);
    searches.set(id, search);
    term.loadAddon(new WebLinksAddon((e, uri) => offer(e, uri, true), { hover: (_e, uri) => enter(uri, true)(), leave }));
    // Cmd/Ctrl+click on a file path offers the apps to open it with
    const files = fileLinks(
      term,
      () => base.current,
      (e, text) => offer(e, text, false),
      (text) => enter(text, false)(),
      leave,
    );
    const onContext = (e: MouseEvent) => {
      if (!hovered) return;
      e.preventDefault();
      e.stopPropagation(); // the pane's own right-click menu is for the pane, not for a link
      show(e, hovered.text, hovered.url);
    };
    host.addEventListener("contextmenu", onContext);
    // xterm loses the link it found on hover when the row draws again (Claude Code redraws all the time): a click
    // that xterm did not take as a link looks for one under the mouse itself. Seen in the capture phase, as a TUI with
    // mouse tracking may keep the click from bubbling; xterm's own link, if any, fires before the lookup ends.
    let down: MouseEvent | null = null;
    const onDown = (e: MouseEvent) => {
      down = e;
      shown = false;
    };
    const onUp = (e: MouseEvent) => {
      const d = down;
      down = null;
      if (e.button !== 0 || !d || Math.abs(d.clientX - e.clientX) > 3 || Math.abs(d.clientY - e.clientY) > 3) return;
      if (term.hasSelection()) return;
      void linkAt(term, e, base.current).then((hit) => {
        if (shown) return;
        if (hit) show(e, hit.text, hit.url);
        // a link wins; otherwise a click on a picture a program drew opens it (not while the program tracks the mouse)
        else {
          const picture = pics.pictureAt(e, true);
          if (picture) openView({ at: picture.at }, null);
        }
      });
    };
    // A pointer over a picture the program drew, when the click would open it
    const onMove = (e: MouseEvent) => {
      if (term.element) term.element.style.cursor = pics.pictureAt(e) ? "pointer" : "";
    };
    host.addEventListener("mousedown", onDown, true);
    host.addEventListener("mouseup", onUp, true);
    host.addEventListener("mousemove", onMove);
    term.open(host);
    try {
      const webgl = new WebglAddon();
      // WebKit caps live WebGL contexts. A tab that loses its context falls back to the DOM renderer.
      webgl.onContextLoss(() => webgl.dispose());
      term.loadAddon(webgl);
    } catch {
      // WebGL unavailable: xterm keeps its DOM renderer.
    }
    fit.fit();
    // After the renderer: the picture layer sits in the screen the renderer sized.
    pics.start();

    // Copy on select: releasing the mouse over a selection copies it, as in most terminals.
    const copyOnSelect = () => {
      if (term.hasSelection())
        void navigator.clipboard.writeText(term.getSelection()).catch((e) => toast.error(tr("Không chép được: {error}", { error: String(e) })));
    };
    host.addEventListener("mouseup", copyOnSelect);

    // Copy and paste follow each OS convention. Ctrl+C always reaches the shell.
    term.attachCustomKeyEventHandler((e) => {
      const modifier = isMac ? e.metaKey : e.ctrlKey && e.shiftKey;
      if (e.type !== "keydown" || !modifier) return true;
      // The newest picture in the larger view (⌘⇧O, Ctrl+Shift+O): Tab stays in the terminal, so the strip has no keyboard path of its own.
      if (e.code === "KeyO" && e.shiftKey) {
        e.preventDefault();
        openView("newest", null);
        return false;
      }
      if (e.code === "KeyC" && term.hasSelection()) {
        void navigator.clipboard.writeText(term.getSelection()).catch((e) => toast.error(tr("Không chép được: {error}", { error: String(e) })));
        return false;
      }
      // The browser's own paste event does the work (text in xterm, images below), with no permission prompt.
      if (e.code === "KeyV") return false;
      return true;
    });

    // The paste event reads an image without the "Paste" prompt that `navigator.clipboard.read()` raises in WebKit.
    // Text is left to xterm's own paste handler.
    term.textarea!.addEventListener(
      "paste",
      (e) => {
        const image = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
        if (!image) return;
        e.preventDefault();
        e.stopPropagation();
        pasteImage(term, pics, image).catch((err) => term.write(`\r\n\x1b[31m${String(err)}\x1b[0m\r\n`));
      },
      true,
    );

    let disposed = false;
    /** This view's spawn or attach has answered: the session of `id` is the one it shows. */
    let own = false;
    /** The program ended or never started, or the host is lost (its banner says so): a key refused from then on is not worth a word. */
    let ended = existing === "ended";
    // Listen before spawning, so the shell's first output is not lost.
    // Output held back while the terminal waits for its repaint after a resize (see refitNow).
    let held: Piece<Notice>[] | null = null;
    // The exit line, when it comes while the output is held: it goes after that output.
    let exitLine = "";
    // xterm gets one chunk at a time; what waits for it is queued here, and past a limit the oldest is skipped.
    const feed = termFeed<Notice>({
      write: (out, notices, mayTell, done) => pics.write(out, notices, mayTell, done),
      hidden: () => document.hidden,
      alt: () => term.buffer.active.type === "alternate",
      skipped: (chars, notices, mayTell) => pics.skipped(chars, notices, command.length === 0, mayTell),
    });
    const give = (text: string, notices: Notice[] = [], skipped?: number) => {
      const piece = { text, notices, clean: pics.clean, skipped };
      if (held) held.push(piece);
      else feed.push([piece]);
    };
    // The guard is in front of everything the host sends, the replay included, and in front of the resize hold.
    const listening = listen<string>(`pty-data:${id}`, (e) => {
      const { out, notices } = pics.filter(e.payload);
      give(out, notices);
    });
    // The host sends only so much before the page says a mark back: at once, also while a resize holds the output.
    const marks = markAnswer((n) => invoke("pty_seen", { id, n }));
    const listeningMark = listen<number>(`pty-mark:${id}`, (e) => marks.mark(e.payload));
    // What the host skipped goes the way of the output. It may have cut inside a sequence: CAN ends that one first.
    const listeningSkipped = listen<{ bytes: number; state: string }>(`pty-skipped:${id}`, (e) => {
      if (!pics.clean) {
        const { out, notices } = pics.filter("\u0018");
        give(out, notices);
      }
      give(e.payload.state, [], e.payload.bytes);
    });
    const listeningExit = listen(`pty-exit:${id}`, () => {
      ended = true;
      marks.stopResending(); // the exit comes after all output
      const rest = pics.flush();
      if (rest) give(rest);
      const line = `\r\n\x1b[2m[${tr("Process đã thoát")}]\x1b[0m\r\n`;
      if (held) exitLine = line;
      else feed.end(line);
      onExit();
    });
    const listeningLost = listen("host-lost", () => {
      ended = true;
      marks.stopResending();
    });
    const listeningState = listen<{ desired: string; observed: string }>(`pty-state:${id}`, (e) =>
      onStopping?.(e.payload.desired === "stopped" && e.payload.observed !== "exited"),
    );
    Promise.all([listening, listeningExit, listeningMark, listeningSkipped])
      .then(() => {
        if (disposed) return;
        // A terminal the host already runs (or ran): its output so far is replayed, no process is started. Its size is the page's now.
        if (existing) {
          return invoke<{ truncated: boolean }>("pty_attach", { id }).then((ok) => {
            own = true;
            if (disposed) return;
            invoke("pty_resize", { id, cols: term.cols, rows: term.rows }).catch(() => {});
            if (ok.truncated) toast.info(tr("Phần đầu của đầu ra đã bị cắt: host chỉ giữ 4 MB gần nhất của mỗi terminal."));
          });
        }
        return invoke<number | null>("pty_spawn", { id, cols: term.cols, rows: term.rows, command, cwd, configDir, primary }).then((pid) => {
          own = true;
          if (!disposed) onSpawn(pid);
        });
      })
      .catch((e) => {
        if (disposed) return;
        ended = true;
        term.write(`\r\n\x1b[31m${String(e)}\x1b[0m\r\n`);
        onExit(true);
      });

    // macOS Vietnamese Telex in WebKit sends no composition events. Each key arrives as `insertReplacementText`
    // holding the whole word so far, which xterm ignores, so only the first letter reached the shell.
    // `word` is what the shell already has of the current word. A replacement erases the part that differs.
    // Telex counts only letters as the word, so any other character ("/", ".", a digit, a space) ends it here too.
    let word = "";
    // Whether xterm sent anything since the last keydown. With Caps Lock on, the IME inserts the word's first capital
    // before Caps Lock's keyup; xterm still sees a key held and drops that text, so "Việt" arrived as "iệt".
    let sent = false;
    term.textarea!.addEventListener("keydown", () => (sent = false), true);
    // Each write is a request of its own, and requests made at the same moment need not arrive in the order made (seen on Windows),
    // so the next one is made when the one before has answered. Never joined: Claude Code takes "text + Enter" in one write as a paste.
    // What still waits when the view goes is dropped: the id may soon belong to a new session.
    let sending: Promise<unknown> = Promise.resolve();
    // A refused key is told after a wait: the refusal can come before the exit event of the program (a held Ctrl+D does that).
    let refusal = "";
    let refusalTimer: ReturnType<typeof setTimeout> | undefined;
    let refusalToast: number | undefined;
    const refused = (e: unknown) => {
      if (disposed || ended) return;
      refusal = String(e);
      refusalTimer ??= setTimeout(() => {
        refusalTimer = undefined;
        if (disposed || ended) return;
        const shown = toast.error(tr("Terminal không nhận được phím bạn vừa gõ: {error}", { error: refusal }));
        if (refusalToast !== undefined && refusalToast !== shown) toast.dismiss(refusalToast);
        refusalToast = shown;
      }, 500);
    };
    const send = (data: string) =>
      (sending = sending.then(() => (disposed ? undefined : invoke("pty_write", { id, data }))).catch(REPORT.test(data) ? () => {} : refused));
    const input = term.onData((data) => {
      sent = true;
      // oxlint-disable-next-line no-control-regex -- a control key (Enter, Esc, arrows) ends the tracked word
      word = /[\x00-\x1f\x7f]/.test(data) ? "" : (word + data).replace(/^.*[^\p{L}\p{M}]/u, "");
      void send(data);
    });
    term.textarea!.addEventListener("input", (e) => {
      const { inputType, data } = e as InputEvent;
      // xterm's own input listener runs first (capture), so `sent` already tells whether it took this text.
      if (inputType === "insertText" && data && !sent) return term.input(data);
      // Telex replaces only letters. macOS's own replacements ("Add full stop with double-space" turns "1  " into
      // "1. ") are not what was typed, so they never reach the shell.
      if (inputType !== "insertReplacementText" || !data || /[^\p{L}\p{M}]/u.test(data)) return;
      let same = 0;
      while (same < word.length && same < data.length && word[same] === data[same]) same++;
      void send("\x7f".repeat(word.length - same) + data.slice(same));
      word = data;
    });
    // Claude Code titles the terminal `<status glyph> Claude Code`, then `<glyph> <topic>` after the first prompt.
    // The glyph spins while it works, so only a changed topic is reported.
    let topic: string | null = null;
    const titled =
      command.length > 0
        ? term.onTitleChange((title) => {
            const next = title.replace(/^[^\p{L}\p{N}]+/u, "");
            const value = next && next !== "Claude Code" ? next : null;
            if (value !== topic) onTopic((topic = value));
          })
        : null;
    // A Claude tab is a full-screen UI, so its screen holds no useful trace. Only Shell tabs are scanned.
    let scan: ReturnType<typeof setTimeout> | undefined;
    const written =
      command.length === 0
        ? term.onWriteParsed(() => {
            clearTimeout(scan);
            scan = setTimeout(() => onTrace(terminalTrace(term)), 500);
          })
        : null;
    // While a window or panel is dragged, the size changes every frame. Each resize makes Claude Code repaint its whole
    // screen, which flickered and lagged, so the terminal refits once the size has held for a moment, and only when the grid changed.
    let fitTimer: ReturnType<typeof setTimeout> | undefined;
    let holdTimer: ReturnType<typeof setTimeout> | undefined;
    const refitNow = () => {
      // A hidden tab (display: none) has no size to fit; it refits when it shows again.
      if (host.clientWidth === 0 || host.clientHeight === 0) return;
      const size = fit.proposeDimensions();
      if (!size || (size.cols === term.cols && size.rows === term.rows)) return;
      // Resized at once, xterm first rewraps the old screen, then Claude Code clears and repaints it over several
      // writes: three different frames, seen as a flash. So the program learns the new size first, its repaint is
      // held back, and the terminal resizes and draws the repaint together, in one frame.
      held ??= [];
      invoke("pty_resize", { id, cols: size.cols, rows: size.rows }).catch(() => {});
      clearTimeout(holdTimer);
      holdTimer = setTimeout(() => {
        term.resize(size.cols, size.rows);
        const parts = held ?? [];
        held = null;
        feed.push(parts);
        if (exitLine) feed.end(exitLine);
        exitLine = "";
      }, 80);
    };
    const refit = () => {
      clearTimeout(fitTimer);
      if (!isDragging()) fitTimer = setTimeout(refitNow, 120);
    };
    const observer = new ResizeObserver(refit);
    observer.observe(host);
    // A font size change alters how many columns and rows fit, so the terminal refits too.
    window.addEventListener("iketerm:font-size", refit);
    window.addEventListener("iketerm:drag-end", refit);

    return () => {
      disposed = true;
      clearTimeout(scan);
      clearTimeout(fitTimer);
      clearTimeout(holdTimer);
      clearTimeout(refusalTimer);
      marks.stopResending();
      if (refusalToast !== undefined) toast.dismiss(refusalToast);
      written?.dispose();
      titled?.dispose();
      files.dispose();
      host.removeEventListener("contextmenu", onContext);
      host.removeEventListener("mousedown", onDown, true);
      host.removeEventListener("mouseup", onUp, true);
      host.removeEventListener("mousemove", onMove);
      observer.disconnect();
      window.removeEventListener("iketerm:font-size", refit);
      window.removeEventListener("iketerm:drag-end", refit);
      host.removeEventListener("mouseup", copyOnSelect);
      input.dispose();
      listening.then((unlisten) => unlisten());
      listeningExit.then((unlisten) => unlisten());
      listeningMark.then((unlisten) => unlisten());
      listeningSkipped.then((unlisten) => unlisten());
      listeningState.then((unlisten) => unlisten());
      listeningLost.then((unlisten) => unlisten());
      // A view with a session of its own ends it, when its tab closes and before it is made anew. One whose spawn or attach failed,
      // or still runs, has none: the id may hold a living session (a host that answered late, IKE-366), which the next spawn joins.
      // It ends the id only when the tab is gone: once React has run its effects, no new view has taken the id.
      // Then detached: the host drops what it still holds for this view, which would wait for a mark for good. The kill
      // goes first: with a host that knows no marks the detach's answer comes after all the unsent output.
      const end = () => {
        void invoke("pty_kill", { id }).catch(() => {});
        void invoke("pty_detach", { id }).catch(() => {});
      };
      if (own) end();
      else queueMicrotask(() => terminals.has(id) || end());
      terminals.delete(id);
      hosts.delete(id);
      searches.delete(id);
      termRef.current = null;
      picsRef.current = null;
      openViewRef.current = null;
      feed.dispose();
      pics.dispose();
      term.dispose();
    };
  }, []);

  useEffect(() => {
    if (active) termRef.current?.focus();
  }, [active]);

  // Padding sits on the outer div. FitAddon measures its parent without subtracting padding,
  // so the div that xterm opens in must have none, or the last rows spill under the status bar.
  return (
    <div className="relative h-full overflow-hidden p-3">
      <div ref={hostRef} className="h-full" />
      <PictureOverlay
        pictures={strip?.pasted ?? []}
        cell={strip?.cell ?? { width: 0, height: 0 }}
        grid={strip?.grid ?? { cols: 0, rows: 0 }}
        notices={strip?.notices ?? []}
        hideRef={hideRef}
        onOpen={(index, opener) => openViewRef.current?.({ pasted: index }, opener)}
        onCloseNotice={(index) => {
          picsRef.current?.closeNotice(index);
          // the strip goes when its last tile closes: the focus goes to the terminal, not to the page
          if (picsRef.current?.notices.length === 0 && (pictures.get(id)?.pasted.length ?? 0) === 0) termRef.current?.focus();
        }}
        onHide={() => {
          picsRef.current?.hide();
          termRef.current?.focus();
        }}
      />
      {view && (
        <TerminalPictureView
          items={view.items}
          start={view.start}
          canHide={(strip?.pasted.length ?? 0) > 0}
          onHide={() => {
            picsRef.current?.hide();
            setView(null);
          }}
          onClose={() => setView(null)}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            (view.opener?.isConnected ? view.opener : termRef.current)?.focus();
          }}
        />
      )}
      <OpenWithMenu target={openAt} onClose={() => setOpenAt(null)} />
    </div>
  );
}
