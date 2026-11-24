import { writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { callsTo, installTauri } from "./mock";

// People mode reads public/office/people/ (47 MB in 39 files) and draws skinned avatars: it needs the real GPU.
test.use({ launchOptions: { args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] } });
test.use({ deviceScaleFactor: 2, viewport: { width: 1440, height: 1000 } }); // a dense display, where a preview of too few pixels shows
test.describe.configure({ timeout: 180_000 });

test("with the people file, the Office seats a person for every agent and Settings shows a picture of every asset", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await installTauri(page, { agents: { 4000: { status: "busy", sessionId: "a", name: null }, 4001: { status: "idle", sessionId: "b", name: null } } });
  // the avatar files read are counted from resource timing, whose buffer keeps 250 entries: the dev server serves every
  // module as its own file, so the app alone can fill it before the Office opens
  await page.addInitScript(() => performance.setResourceTimingBufferSize(5000));
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press("Meta+t");
    await page.getByRole("option", { name: "Claude" }).first().click();
  }
  // the clips arrive late, so the moment before the people are in can be seen
  await page.route("**/office/people/clips/**", async (r) => (await new Promise((ok) => setTimeout(ok, 1500)), r.continue()));
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  // people are the only look: while their files are read the scene is hidden behind a loading line, never chibis
  await expect(page.locator("#of-loading")).toBeVisible();
  await expect(page.locator("#of-c")).toHaveCSS("visibility", "hidden");
  await expect(page.locator(".lbl-agent")).toHaveCount(2, { timeout: 30_000 });
  // every character of the map has its person: the two agents, the runners, the watchers
  await page.waitForFunction(
    () => {
      const w = (window as any).__walk;
      return w && w.PPL.total >= 2 && w.PPL.list.length === w.PPL.total;
    },
    null,
    { timeout: 120_000 },
  );
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "test-results/office-people.png" });
  expect(errors).toEqual([]);
  await expect(page.locator("#of-loading")).toBeHidden();
  // the couriers wear only the plain, worn clothes, and nobody else does
  const wear = await page.evaluate(() => {
    const plain = ["Male_Adult_04", "Male_Adult_09", "Male_Adult_11", "Male_Adult_20", "Female_Adult_12", "Female_Adult_17"],
      list = (window as any).__walk.PPL.list;
    return {
      couriers: list.filter((it: any) => it.data.courier).map((it: any) => [it.data.name, plain.includes(it.person.id)]),
      others: list.filter((it: any) => !it.data.courier && plain.includes(it.person.id)).length,
    };
  });
  expect(wear.couriers.length).toBeGreaterThan(0);
  for (const [name, plain] of wear.couriers) {
    expect(["Culi", "Nô lệ"]).toContain(name);
    expect(plain).toBe(true);
  }
  expect(wear.others).toBe(0);
  // a character's carrier shows nothing but its person
  expect(
    await page.evaluate(() => {
      const w = (window as any).__walk;
      let shown = 0;
      for (const it of w.PPL.list) for (const c of it.ch.g.children) if (c.visible && c !== it.person?.root) shown++;
      return shown;
    }),
  ).toBe(0);
  // scenery textures go to the GPU at 512 px: WebKit holds about 25 MB per 1024 px texture
  expect(
    await page.evaluate(() => {
      let big = 0;
      for (const e of Object.values<any>((window as any).__walk.PPL.env))
        e.scene.traverse((o: any) => {
          for (const k of ["map", "normalMap", "roughnessMap"]) if (o.material?.[k]?.image?.width > 512) big++;
        });
      return big;
    }),
  ).toBe(0);
  // only the avatars somebody wears are read, not all of them
  const worn = () => page.evaluate(() => [...new Set<string>((window as any).__walk.PPL.list.map((it: any) => it.person.id))].sort());
  const read = () =>
    page.evaluate(() => [...new Set(performance.getEntriesByType("resource").flatMap((e) => /\/office\/people\/(\w+)\.js/.exec(e.name)?.[1] ?? []))].sort());
  expect(await read()).toEqual(await worn());
  // walk view reads the PM's own avatar when it needs it
  await page.locator("#of-walkview").click();
  await expect.poll(() => page.evaluate(() => (window as any).__walk.rig?.human?.id)).toBe(await page.evaluate(() => (window as any).__walk.WK.pm));
  // (and, with the city round the company office, the four street-clothes avatars of the riders: world/city.js)
  const riders = ["Male_Adult_02", "Female_Adult_01", "Male_Adult_05", "Female_Adult_03"];
  await expect.poll(async () => (await read()).length, { timeout: 30000 }).toBe(new Set([...(await worn()), await page.evaluate(() => (window as any).__walk.WK.pm as string), ...riders]).size);
  await page.locator("#of-walkview").click();

  await page.getByRole("button", { name: "Cài đặt", exact: true }).click();
  const settings = page.getByRole("region", { name: "Cài đặt" });
  await settings.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Asset Office" }).click();
  const kinds = settings.getByRole("group", { name: "Loại asset" });
  const env = await page.evaluate(async () => {
    const E = (await import("/src/office/scene.js")).OFFICE_ENV;
    return { all: Object.values(E).flat().length, materials: E.materials.length };
  });
  // maps are files and show at once; nothing else is drawn until its kind is chosen
  const maps = settings.getByRole("region", { name: "Bản đồ" });
  const order: string[] = await page.evaluate(async () => (await import("/src/office/scene.js")).OFFICE_MAPS.map((m: string[]) => m[1] || m[0]));
  await expect(maps.locator("code")).toHaveText(order);
  await expect(settings.locator("img")).toHaveCount(order.length);
  await expect(kinds.getByRole("button", { name: "Nhân vật", exact: true })).toBeVisible(); // no count: not drawn yet
  // grouped by draft set, as on the drafts page
  await expect(maps.locator("h4")).toHaveText([/^Công ty/]);
  await expect
    .poll(() => maps.locator("img").evaluateAll((l) => l.map((i) => (i as HTMLImageElement).naturalWidth)), { timeout: 20_000 })
    .toEqual(Array(order.length).fill(1600));
  // scenery by the maps that draw it: with one map, the street round its building is that map's own, as is its low wooden cabinet
  await kinds.getByRole("button", { name: /Nội thất/ }).click();
  await expect(settings.locator("[aria-busy=false]")).toBeVisible({ timeout: 120_000 });
  const models = settings.getByRole("region", { name: "Nội thất" });
  await expect(settings.locator("img")).toHaveCount(env.all - env.materials); // every model, in its groups
  await expect(models).toContainText(`Nội thất · ${env.all - env.materials}`);
  await expect(models.getByRole("group", { name: "G1 · Công ty" }).getByRole("button", { name: "Đèn đường", exact: true })).toBeVisible();
  await expect(models.getByRole("group", { name: "G1 · Công ty" }).getByRole("button", { name: "Tủ gỗ thấp" })).toBeVisible();
  await kinds.getByRole("button", { name: /Vật liệu/ }).click();
  await expect(settings.getByRole("region", { name: "Vật liệu" }).getByRole("group", { name: "Dùng chung nhiều bản đồ" })).toContainText("Nhựa đường");
  // one page of people (16 of 40)
  await kinds.getByRole("button", { name: /Nhân vật/ }).click();
  await expect(settings.locator("[aria-busy=false]")).toBeVisible({ timeout: 120_000 });
  const people = settings.getByRole("region", { name: "Nhân vật" });
  await expect(people).toContainText("Nhân vật · 40");
  await expect(people.locator("img")).toHaveCount(16);
  await people.getByRole("button", { name: "Trang sau" }).click();
  await people.getByRole("button", { name: "Trang sau" }).click();
  await expect(people.locator("img")).toHaveCount(8);
  await expect(people.getByRole("button", { name: "Trang sau" })).toBeDisabled();
  // a clip has a picture of its pose, and opens as a moving preview
  await kinds.getByRole("button", { name: /Hoạt cảnh/ }).click();
  await expect(settings.locator("[aria-busy=false]")).toBeVisible({ timeout: 120_000 });
  const clips = settings.getByRole("region", { name: "Hoạt cảnh" });
  await expect(clips.locator("img")).toHaveCount(16);
  await clips.screenshot({ path: "test-results/office-assets-clips.png" });
  await clips.getByRole("button", { name: "Đi bộ" }).click();
  const player = page.getByRole("dialog").getByRole("img", { name: "Đi bộ" });
  await expect(player).toHaveAttribute("data-playing", "", { timeout: 30_000 });
  // drawn at the screen's own pixels, not stretched
  expect(await player.evaluate((c: HTMLCanvasElement) => c.width / c.clientWidth)).toBeCloseTo(2, 1);
  // what is on screen changes from one moment to the next: it moves
  const frameOf = async () => (await player.screenshot()).toString("base64");
  const first = await frameOf();
  await expect.poll(frameOf).not.toBe(first);
  await page.screenshot({ path: "test-results/office-assets-clip.png" });
  await page.keyboard.press("Escape");
  // the busy clip is shown as the Office plays it: at a desk, hands on the keys
  await clips.getByRole("button", { name: /Đang chạy: ngồi gõ phím/ }).click();
  await expect(page.getByRole("dialog").getByRole("img")).toHaveAttribute("data-playing", "", { timeout: 30_000 });
  // the preview stays inside its dialog, whatever the window's height
  const [dlg, cv] = await Promise.all([page.getByRole("dialog").boundingBox(), page.getByRole("dialog").getByRole("img").boundingBox()]);
  expect(cv!.x).toBeGreaterThanOrEqual(dlg!.x);
  expect(cv!.x + cv!.width).toBeLessThanOrEqual(dlg!.x + dlg!.width);
  expect(cv!.y + cv!.height).toBeLessThanOrEqual(dlg!.y + dlg!.height);
  await page.waitForTimeout(500);
  await page.getByRole("dialog").screenshot({ path: "test-results/office-assets-typing.png" });
  await page.keyboard.press("Escape");
  await settings.screenshot({ path: "test-results/office-assets.png" });
  // the filter: by text without accents, in the chosen kind; a picture opens large
  await kinds.getByRole("button", { name: /Nhân vật/ }).click();
  await settings.getByLabel("Lọc asset").fill("nu vest");
  await expect(settings.locator("img")).toHaveCount(3);
  await settings.getByLabel("Lọc asset").press("Enter");
  // Settings is one form: the catalogue's buttons and its search box must not save it
  await expect(page.getByText("Đã lưu cài đặt.")).toHaveCount(0);
  await settings.locator("li button").first().click();
  await expect(page.getByRole("dialog").getByRole("img", { name: /Nữ · vest/ })).toBeVisible();
  await page.screenshot({ path: "test-results/office-assets-open.png" });
  // the chips never sit under the map cards' check marks when the list scrolls
  await page.keyboard.press("Escape");
  await settings.getByLabel("Lọc asset").fill("");
  await kinds.getByRole("button", { name: /Bản đồ/ }).click();
  // scroll the check mark of a map card right under the chips, which stay at the top
  // five maps fill one row of a big window: a small one wraps the cards and makes the settings pane scroll
  await page.setViewportSize({ width: 900, height: 360 });
  const mark = maps.getByRole("button", { name: "Dùng Công ty" }),
    chips = settings.locator(".sticky", { has: page.getByRole("group", { name: "Loại asset" }) });
  // wheel the pane until the card's check mark sits right under the chips, which stay at the top
  await mark.hover();
  for (let i = 0; i < 2; i++) await page.mouse.wheel(0, (await mark.boundingBox())!.y - (await chips.boundingBox())!.y - 12);
  const under = await mark.evaluate((b) => {
    const r = b.getBoundingClientRect();
    return document
      .elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      ?.closest(".sticky")
      ?.querySelector("[role=group]")
      ? "chips"
      : "card";
  });
  expect(under).toBe("chips");
  expect(errors).toEqual([]);
});

test("ambience: four menus change the light and the decorations without a rebuild", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem("office.map", "company");
    localStorage.setItem("office.ambience", JSON.stringify({ season: "summer", weather: "auto", time: "noon", festival: "auto" }));
  });
  await installTauri(page, { agents: { 4000: { status: "busy", sessionId: "a", name: null } } });
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.keyboard.press("Meta+t");
  await page.getByRole("option", { name: "Claude" }).first().click();
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.AMB.now, null, { timeout: 120_000 });
  const amb = () => page.evaluate(() => (window as any).__walk.AMB.now);
  const world = () => page.evaluate(() => (window as any).__walk.world.uuid);
  const pick = async (menu: string, option: string) => {
    if (await page.locator("#of-gearBox").isHidden()) await page.locator("#of-gear").click(); // the menus live under ⚙ (master plan H1)
    await page.locator(`#of-${menu} .dd-btn`).click();
    await page.locator(`#of-${menu}-menu`).getByRole("option", { name: option, exact: true }).click(); // "Tự động" carries the same word as a hint
  };
  // the stored choices come back; the menus offer "Auto" first, and no snow in summer
  expect(await amb()).toMatchObject({ season: "summer", time: "noon" });
  await expect(page.locator("#of-aSeason .dd-btn .v")).toHaveText("Hạ");
  await expect(page.locator("#of-aWeather [role=option]")).toHaveText([/^Tự động/, "Quang", "Nhiều mây", "Mưa", "Sương mù"]);
  const built = await world();
  // the five maps are closed halls: rain shows only in the windows, nothing falls inside; a festival puts solid
  // decorations in the lobby
  await pick("aWeather", "Mưa");
  await pick("aFest", "Giáng sinh");
  await pick("aTime", "Tối");
  expect(await amb()).toMatchObject({ weather: "rain", festival: "christmas", time: "night" });
  expect(await page.evaluate(() => (window as any).__walk.AMB.fx)).toBeNull();
  expect(await page.evaluate(() => (window as any).__walk.AMB.deco?.userData.festival)).toBe("christmas");
  // winter offers snow
  await pick("aSeason", "Đông");
  await pick("aWeather", "Tuyết");
  expect(await amb()).toMatchObject({ season: "winter", weather: "snow" });
  expect(await page.evaluate(() => (window as any).__walk.AMB.fx)).toBeNull();
  // back to summer: snow is not offered and falls back to clear
  await pick("aSeason", "Hạ");
  expect((await amb()).weather).toBe("clear");
  expect(await page.evaluate(() => (window as any).__walk.AMB.fx)).toBeNull();
  // none of it rebuilt the map, and the choices are kept
  expect(await world()).toBe(built);
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem("office.ambience")))!)).toMatchObject({
    season: "summer",
    festival: "christmas",
    time: "night",
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: "test-results/office-ambience.png" });
  expect(errors).toEqual([]);
});

/** Spec 5.2 on the map on screen: a free start in a named zone, every checkpoint reachable on foot, everyone in their room. */
async function contract(page: Page, map: string) {
  const r = await page.evaluate(() => {
    const w = (window as any).__walk,
      WK = w.WK;
    w.walkSolids();
    // the floor plan as the player meets it: a circle of radius 0.38 against every solid rectangle of its floor
    const PR = 0.38,
      // the office and its street: with the city round it the walkable bounds are kilometres wide
      HB = WK.homeBounds,
      B = HB ? { x0: Math.max(WK.bounds.x0, HB.x0 - 40), x1: Math.min(WK.bounds.x1, HB.x1 + 40), z0: Math.max(WK.bounds.z0, HB.z0 - 40), z1: Math.min(WK.bounds.z1, HB.z1 + 40) } : WK.bounds,
      free = (x: number, z: number, y = 0) =>
        x > B.x0 &&
        x < B.x1 &&
        z > B.z0 &&
        z < B.z1 &&
        !w.walkFloor(y).some((s: any) => (x - Math.max(s.x0, Math.min(x, s.x1))) ** 2 + (z - Math.max(s.z0, Math.min(z, s.z1))) ** 2 < PR * PR),
      // a zone on a floor of a tall map carries its height
      zoneAt = (x: number, z: number, y = 0) =>
        WK.zones.find((zn: any) => x >= zn.x0 && x <= zn.x1 && z >= zn.z0 && z <= zn.z1 && (zn.y === undefined || Math.abs(y - zn.y) < 2))?.name;
    WK.pmRoom.updateMatrixWorld(true);
    const start = WK.pmRoom.localToWorld((WK.pmSpawn ?? new w.THREE.Vector3(0.1, 0, 1.35)).clone());
    // every cell the player can walk to from the start, on a 0.25 grid, up and down decks and stairs
    const step = 0.25,
      seen = new Set<string>(),
      key = (i: number, j: number, y: number) => `${i},${j},${Math.round(y * 4)}`,
      queue: [number, number, number][] = [[Math.round(start.x / step), Math.round(start.z / step), start.y]];
    seen.add(key(...queue[0]));
    while (queue.length) {
      const [i, j, y] = queue.pop()!;
      for (const [di, dj] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const h = w.walkHeight((i + di) * step, (j + dj) * step, y);
        if (h === null) continue;
        const k = key(i + di, j + dj, h);
        if (!seen.has(k) && free((i + di) * step, (j + dj) * step, h)) (seen.add(k), queue.push([i + di, j + dj, h]));
      }
    }
    const reached = (x: number, z: number, y: number) =>
      [-1, 0, 1].some((a) => [-1, 0, 1].some((b) => seen.has(key(Math.round(x / step) + a, Math.round(z / step) + b, y))));
    return {
      start: { free: free(start.x, start.z, start.y), zone: zoneAt(start.x, start.z, start.y) },
      unreached: w.walkCheckpoints().flatMap((c: any) => {
        const f = w.walkFree(c.x, c.z, c.y);
        return f && reached(f.x, f.z, c.y) ? [] : [`${c.name} (free spot ${f ? `${f.x.toFixed(1)}, ${f.z.toFixed(1)}, ${c.y}` : "none"})`];
      }),
      astray: w.PPL.list
        .filter((it: any) => !it.inYard && !it.data.courier && !it.data.monitor && it.room)
        .flatMap((it: any) => {
          const p = it.ch.g.getWorldPosition(new w.THREE.Vector3());
          return zoneAt(p.x, p.z, p.y) === it.room ? [] : [`${it.data.name} in ${zoneAt(p.x, p.z, p.y)}, not ${it.room}`];
        }),
      offFloor: w.PPL.list.flatMap((it: any) => {
        const p = it.ch.g.getWorldPosition(new w.THREE.Vector3());
        return p.x > B.x0 && p.x < B.x1 && p.z > B.z0 && p.z < B.z1 ? [] : [it.data.name];
      }),
    };
  });
  expect.soft(r.start, map).toEqual({ free: true, zone: expect.any(String) }); // a named zone (the row of rooms keeps its PM room in the lobby)
  expect.soft(r.unreached, map).toEqual([]);
  expect.soft(r.astray, map).toEqual([]);
  expect.soft(r.offFloor, map).toEqual([]);
}
// MAPS=corridor,garage checks only those maps (a map being worked on), every map otherwise
const MAP_IDS = process.env.MAPS?.split(",") ?? ["company"];

test("every map keeps the spec's contract: a free start, checkpoints the player can walk to, agents in their own rooms", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await installTauri(page, {
    agents: {
      4000: { status: "busy", sessionId: "a", name: null },
      4001: { status: "idle", sessionId: "b", name: null },
      4002: { status: "waiting", waitingFor: "permission prompt", sessionId: "c", name: null },
    },
    background: [{ sessionId: "bg1", pid: 5000, cwd: "/repo/app", name: "nightly", status: "idle" }],
  } as any);
  // the Office opens only the maps chosen in Settings
  await page.addInitScript((ids) => localStorage.setItem("office.maps", JSON.stringify(ids)), MAP_IDS);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("Meta+t");
    await page.getByRole("option", { name: "Claude" }).first().click();
  }
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk, null, { timeout: 60_000 });
  for (const map of MAP_IDS) {
    await page.evaluate((m) => (window as any).__walk.setMap(m), map);
    await page.waitForFunction(
      (m) => {
        const w = (window as any).__walk;
        return w?.WK.map === m && w.PPL.total >= 3 && w.PPL.list.length === w.PPL.total;
      },
      map,
      { timeout: 120_000 },
    );
    await contract(page, map);
  }
  expect(errors).toEqual([]);
});

test("every map seats a big team: five projects, several worktrees, agents with subagents and tasks", async ({ page }) => {
  // The app's sample has one project; a map that only fits a few rooms passes with it and breaks on a real day.
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await installTauri(page, { agents: { 4000: { status: "idle", sessionId: "a", name: null } } });
  // the Office opens only the maps chosen in Settings
  await page.addInitScript((ids) => localStorage.setItem("office.maps", JSON.stringify(ids)), MAP_IDS);
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.keyboard.press("Meta+t");
  await page.getByRole("option", { name: "Claude" }).first().click();
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk, null, { timeout: 60_000 });
  const ST = ["busy", "idle", "waiting", "shell", "busy", "stuck"];
  let n = 0;
  const agent = (wt: string, i: number, subs: number, tasks: number) => {
    const id = `t${++n}`;
    return {
      id,
      name: `${wt}-${i}`,
      status: ST[n % ST.length],
      topic: "",
      branch: wt,
      cpu: null,
      waitingFor: null,
      ask: null,
      queued: null,
      subs: [...Array(subs)].map((_, k) => ({ id: `${id}s${k}`, type: "Explore", description: `sub ${k}`, done: k === 0 })),
      tasks: [...Array(tasks)].map((_, k) => ({ id: `${id}k${k}`, description: "npm test", running: true })),
    };
  };
  const shape = [[3, 2], [1], [2, 1, 2], [4], [1, 1]];
  const data = {
    projects: shape.map((wts, p) => ({
      name: `proj-${p + 1}`,
      worktrees: wts.map((agents, w) => ({
        name: `proj-${p + 1}-wt${w + 1}`,
        branch: w ? `feat-${w}` : "main",
        ports: w ? [] : [{ port: 3000 + p, command: "vite" }],
        agents: [...Array(agents)].map((_, i) => agent(`p${p + 1}w${w + 1}`, i, (i + p) % 4, i % 2)),
      })),
    })),
    yard: [agent("bg", 1, 0, 0), agent("bg", 2, 0, 0)].map((a, i) => ({ ...a, id: `bg:${i}` })),
    monitors: [],
  };
  await page.evaluate((d) => (window as any).__walk.feed(d), data);
  for (const map of MAP_IDS) {
    await page.evaluate((m) => (window as any).__walk.setMap(m), map);
    await page.waitForFunction(
      (m) => {
        const w = (window as any).__walk;
        return w?.WK.map === m && w.PPL.total > 40 && w.PPL.list.length === w.PPL.total;
      },
      map,
      { timeout: 120_000 },
    );
    await contract(page, map);
    // the spec's budget (section 7.2): at most 500 draw calls a frame. Glass that bends light (a clock's cover) once
    // made three.js draw everything twice and put nine maps over it.
    await page.waitForFunction(() => (window as any).__walk.WK.batch?.done, null, { timeout: 60_000 }); // after the merge pass
    const calls = await page.evaluate(() => {
      const w = (window as any).__walk;
      w.renderer.info.autoReset = true;
      w.renderer.render(w.world.parent, w.camera0);
      return w.renderer.info.render.calls;
    });
    expect.soft(calls, `${map}: draw calls`).toBeLessThanOrEqual(500);
    if (process.env.MAP_SHOTS) {
      // MAP_SHOTS=1: the overview of each map without people, for Settings → Asset Office → Bản đồ
      const url: string = await page.evaluate(() => (window as any).__walk.shot());
      writeFileSync(`public/office/maps/${map}.webp`, Buffer.from(url.split(",")[1], "base64"));
    }
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/big-${map}.png` }); // SHOT: a folder outside test-results, which each run empties
  }
  expect(errors).toEqual([]);
});
