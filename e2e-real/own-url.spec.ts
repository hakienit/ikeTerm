import { expect } from "chai";
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import { closeApp, invoke, openApp, reset, stopHost, until } from "./session.ts";

/**
 * IKE-345 on the real app and its real web views (WKWebView, WebView2, WebKitGTK): the app's own web view never leaves the app's address,
 * no other web view goes to it, and an outside page gets no command. The outside site is a server on 127.0.0.1; its witnesses are the request
 * log and, for the app's own web view, the report a page of the site sends once it runs.
 *
 * The embedded driver of macOS finds no window while a browser tab exists, so there a tab is used by one script that closes it. Only the
 * Windows look inside a frame keeps a tab open between driver commands.
 */
const APP = process.platform === "win32" ? "http://tauri.localhost/" : "tauri://localhost/";

const script = (body: string) => `<!doctype html><title>outside</title><body><script>${body}</script>`;
/** A page reports once, then marks its address: that is what the test can watch from the app, and the document stays. */
const SAY = `let told;const say=(t)=>told??=fetch("/said?"+encodeURIComponent(t)).then(()=>{location.hash="done"});`;

/** Sends itself to the app's address. Still here after a while, it moves on to a normal page, which a page that left cannot do. */
const leavePage = script(`fetch("/tried").then(()=>{location.href=${JSON.stringify(APP)};setTimeout(()=>{location.href="/stayed.html"},3000)})`);

const commandPage = script(`${SAY}
const tauri=window.__TAURI_INTERNALS__;
if(!tauri) say("no internals"); else {
  setTimeout(()=>say("no answer"),10000);
  tauri.invoke("host_status").then(()=>say("answered"),(e)=>say("refused: "+e));
}`);

/**
 * Frames the app's address and a normal page of another origin, and says of each whether it is still the empty document a frame starts
 * with. A refused frame navigation leaves it so; a loaded page never reads so. A frame refused by the CSP holds an error page instead,
 * which no page can tell from a loaded one (Chromium gives both a load event and throws for both): the driver looks inside, on Windows.
 */
const framePage = (app: string, other: string) =>
  script(`${SAY}
const left=(f)=>{try{return f.contentWindow.location.href!=="about:blank"}catch{return true}};
const holds=([id,src])=>new Promise((done)=>{
  const f=document.createElement("iframe");
  const report=()=>done([id,left(f)?"a document":"about:blank"]);
  const limit=setTimeout(report,8000);
  f.onload=()=>{if(left(f)){clearTimeout(limit);report()}};
  f.id=id;f.src=src;document.body.append(f);
});
Promise.all(Object.entries(${JSON.stringify({ app, open: `${other}/plain.html`, denied: `${other}/denied.html` })}).map(holds))
  .then((all)=>say(JSON.stringify(Object.fromEntries(all))));`);

/** Says it ran in a page, with its path and whether it is the top document. A response nobody renders (prefetch) says nothing. */
const ranPage = script(`fetch("/ran?"+encodeURIComponent(location.pathname+" top="+(top===self))).then(()=>{location.hash="done"});`);

describe("ikeTerm keeps its own address to itself (IKE-345)", function () {
  this.timeout(120000);
  let browser: any;
  let outside = "";
  let other = "";
  const servers: Server[] = [];
  /** Paths the outside site was asked for, by either of its two origins. */
  const asked: string[] = [];

  async function serve() {
    const server = createServer((req, res) => {
      const path = req.url ?? "";
      asked.push(path);
      const page =
        path === "/leave.html"
          ? leavePage
          : path === "/command.html"
            ? commandPage
            : path === "/frame.html"
              ? framePage(APP, other)
              : path.startsWith("/main-")
                ? ranPage
                : script("");
      res.writeHead(200, {
        "content-type": "text/html",
        "cache-control": "no-store",
        ...(path.startsWith("/denied") ? { "content-security-policy": "frame-ancestors 'none'" } : {}),
      });
      res.end(page);
    });
    servers.push(server);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  before(async () => {
    await reset();
    outside = await serve();
    other = await serve();
    browser = await openApp();
    await (await browser.$(".xterm")).waitForExist({ timeout: 30000 });
    await browser.setTimeout({ script: 60000 });
  });

  after(async () => {
    if (browser) await closeApp(browser);
    await stopHost();
    for (const s of servers) {
      s.closeAllConnections();
      s.close();
    }
  });

  /** Opens a browser tab on `url`, follows its address until it is `last` or one of the app's, and closes the tab. */
  async function visit(url: string, last: string): Promise<string[]> {
    const r = await browser.executeAsync(
      (url: string, last: string, app: string, done: (r: { seen: string[]; err?: string }) => void) => {
        const call = (command: string, args: object) => (window as any).__TAURI_INTERNALS__.invoke(command, args);
        const id = "e2eown";
        const seen: string[] = [];
        (async () => {
          await call("browser_show", { id, url, x: 300, y: 200, width: 300, height: 200 });
          try {
            const end = Date.now() + 30000;
            while (Date.now() < end) {
              const at: string | null = await call("browser_url", { id });
              if (at && at !== seen[seen.length - 1]) seen.push(at);
              if (at === last || at?.startsWith(app)) break;
              await new Promise((r) => setTimeout(r, 100));
            }
          } finally {
            await call("browser_close", { id });
          }
        })().then(
          () => done({ seen }),
          (e) => done({ seen, err: String(e) }),
        );
      },
      url,
      last,
      APP,
    );
    expect(r.err, r.seen.join(" -> ")).to.equal(undefined);
    return r.seen;
  }

  /** What a page of the outside site reported. */
  const said = () => {
    const path = asked.find((p) => p.startsWith("/said?"));
    return path && decodeURIComponent(path.slice("/said?".length));
  };

  /** The reports of the `/main-*` pages that ran. */
  const ran = () => asked.filter((p) => p.startsWith("/ran?")).map((p) => decodeURIComponent(p.slice("/ran?".length)));

  it("a browser tab cannot send itself to the app's address, and still moves between normal pages", async () => {
    const seen = await visit(`${outside}/leave.html`, `${outside}/stayed.html`);
    expect(asked, "the page did not try to leave").to.include("/tried");
    expect(seen.filter((u) => u.startsWith(APP))).to.deep.equal([]);
    expect(seen[seen.length - 1], seen.join(" -> ")).to.equal(`${outside}/stayed.html`);
  });

  it("a command called from an outside page is refused", async () => {
    asked.length = 0;
    expect(await invoke(browser, "host_status"), "the app itself may call it").to.be.an("object");
    await visit(`${outside}/command.html`, `${outside}/command.html#done`);
    expect(said()).to.match(/^refused: .*not allowed/i);
  });

  it("an outside page that frames the app's address gets no app in the frame", async () => {
    asked.length = 0;
    const url = `${outside}/frame.html`;
    if (process.platform !== "win32") {
      await visit(url, `${url}#done`);
      const frames = JSON.parse(said() ?? "{}");
      // the rule refuses the frame's navigation, so the frame stays empty; a page that does load reads differently
      expect(frames, said()).to.include({ app: "about:blank", open: "a document" });
      return;
    }
    // WebView2 asks the navigation rule about top frames only: here the CSP alone holds, and only the driver sees inside a frame
    const main = await browser.getWindowHandle();
    const tab = { id: "e2eown" };
    const inside: Record<string, string> = {};
    await invoke(browser, "browser_show", { ...tab, url, x: 300, y: 200, width: 300, height: 200 });
    try {
      await until("the page to have tried its frames", 30000, said);
      await until("the driver to list the browser tab", 15000, async () => {
        for (const handle of await browser.getWindowHandles()) {
          await browser.switchToWindow(handle);
          if ((await browser.getUrl()).startsWith(url)) return true;
        }
        return false;
      });
      for (const id of ["app", "open", "denied"]) {
        await browser.switchFrame(null);
        await browser.switchFrame(await browser.$(`#${id}`));
        inside[id] = await browser.execute(() => location.href);
      }
    } finally {
      await browser.switchToWindow(main);
      await invoke(browser, "browser_close", tab);
    }
    console.log(`      in the frames: ${JSON.stringify(inside)}`);
    expect(inside.open, "a page that may be framed is seen as itself").to.equal(`${other}/plain.html`);
    expect(inside.app, "the app's address is in the frame").to.not.contain("tauri.localhost");
    expect(inside.app, "it is what a frame refused by frame-ancestors holds").to.equal(inside.denied);
  });

  it("the app's web view does not leave for an outside site", async () => {
    asked.length = 0;
    /** Clicks an SVG link that has only `xlink:href`, as the reported link did. */
    const clickSvgLink = (href: string) =>
      browser.execute((href: string) => {
        const node = (name: string) => document.createElementNS("http://www.w3.org/2000/svg", name);
        const svg = node("svg");
        const a = node("a");
        const text = node("text");
        a.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", href);
        a.append(text);
        svg.append(a);
        document.body.append(svg);
        text.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        svg.remove();
      }, href);
    const windows = process.platform === "win32";
    let home = "";
    /** The app's page is the same document, still at its own address. */
    const unmoved = async () => expect(await browser.execute(() => [(window as any).__ikeStayed, location.href])).to.deep.equal([true, home]);
    const mainRan = () => ran().filter((r) => /^\/main-(location|svg) /.test(r));
    const mainAsked = () => asked.filter((p) => p === "/main-location" || p === "/main-svg");
    const stays = async (path: string) => {
      // on Windows a request comes before the navigation is over: only a page that ran ends the wait early
      await until(path, 3000, () => mainRan().some((r) => r.startsWith(`${path} `)) || (!windows && asked.includes(path))).catch(() => {});
      expect(mainRan(), "an outside page ran in the app's web view").to.deep.equal([]);
      if (!windows) expect(mainAsked(), "the app's web view asked the outside site").to.deep.equal([]);
      await unmoved();
    };

    // a click made this way does follow an SVG link: one to a place in the same page moves there
    await clickSvgLink("#ike-svg");
    await until("the SVG link in the same page to be followed", 5000, () => browser.execute(() => location.hash === "#ike-svg"));
    home = await browser.execute(() => {
      history.replaceState(null, "", location.pathname);
      (window as any).__ikeStayed = true;
      return location.href;
    });

    await browser.execute((url: string) => {
      setTimeout(() => (location.href = url), 0);
    }, `${outside}/main-location`);
    await stays("/main-location");
    await clickSvgLink(`${outside}/main-svg`);
    await stays("/main-svg");

    // the witness works: the same page in a browser tab, at a path of its own, does report that it ran
    await visit(`${outside}/main-control`, `${outside}/main-control#done`);
    expect(ran(), "a page that runs reports it").to.include("/main-control top=true");

    // and nothing came late from the app's own web view
    expect(mainRan(), "an outside page ran in the app's web view").to.deep.equal([]);
    // WebView2 may send the GET of a navigation the rule cancels (wry 0.57.0, webview2/mod.rs:741, SetCancel). Microsoft, on
    // ICoreWebView2NavigationStartingEventArgs::Cancel: "the content of the current page is intact. For performance reasons,
    // GET HTTP requests may happen, while the host is responding." So there a request alone does not prove the page left.
    if (windows) console.log(`      asked for by cancelled navigations: ${JSON.stringify(mainAsked())}`);
    else expect(mainAsked(), "the app's web view asked the outside site").to.deep.equal([]);
    await unmoved();
    expect(await invoke(browser, "host_status"), "the app still answers").to.be.an("object");
  });
});
