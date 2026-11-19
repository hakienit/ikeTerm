import { expect, test } from "@playwright/test";
import { callsTo, installTauri } from "./mock";

// People mode reads public/office/people/ (47 MB in 39 files) and draws skinned avatars: it needs the real GPU.
test.use({ launchOptions: { args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] } });
test.use({ deviceScaleFactor: 2, viewport: { width: 1440, height: 1000 } }); // a dense display, where a preview of too few pixels shows
test.describe.configure({ timeout: 180_000 });

test("with the people file, the Office seats a person for every agent and Settings shows a picture of every asset", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await installTauri(page, { agents: { 4000: { status: "busy", sessionId: "a", name: null }, 4001: { status: "idle", sessionId: "b", name: null } } });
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
  expect((await read()).length).toBe((await worn()).length + 1);
  await page.locator("#of-walkview").click();

  await page.getByRole("button", { name: "Cài đặt" }).click();
  const settings = page.getByRole("region", { name: "Cài đặt" });
  await settings.getByRole("navigation", { name: "Mục cài đặt" }).getByRole("button", { name: "Asset Office" }).click();
  await settings.getByRole("button", { name: "Tải bản xem trước" }).click();
  await expect(settings.locator("[aria-busy=false]")).toBeVisible({ timeout: 120_000 });
  // one page each: 16 of the 40 people, the 13 clips, the 2 materials, and 12 of the scenery models
  await expect(settings.locator("img")).toHaveCount(43);
  await expect(settings.getByRole("region", { name: "Nội thất" })).toContainText(
    `Nội thất · ${await page.evaluate(async () => Object.values((await import("/src/office/scene.js")).OFFICE_ENV).flat().length - 2)}`,
  );
  const people = settings.getByRole("region", { name: "Nhân vật" });
  await expect(people).toContainText("Nhân vật · 40");
  await people.getByRole("button", { name: "Trang sau" }).click();
  await people.getByRole("button", { name: "Trang sau" }).click();
  await expect(people.locator("img")).toHaveCount(8);
  await expect(people.getByRole("button", { name: "Trang sau" })).toBeDisabled();
  await people.getByRole("button", { name: "Trang trước" }).click();
  await people.getByRole("button", { name: "Trang trước" }).click();
  // a clip has a picture of its pose, and opens as a moving preview
  const clips = settings.getByRole("region", { name: "Hoạt cảnh" });
  await expect(clips.locator("img")).toHaveCount(13);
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
  // the filter: by kind, then by text without accents; a picture opens large
  const kinds = settings.getByRole("group", { name: "Loại asset" });
  await kinds.getByRole("button", { name: /Nội thất/ }).click();
  await expect(settings.locator("img")).toHaveCount(12); // the first page
  await kinds.getByRole("button", { name: /Tất cả/ }).click();
  await settings.getByLabel("Lọc asset").fill("nu vest");
  await expect(settings.locator("img")).toHaveCount(3);
  await settings.getByLabel("Lọc asset").press("Enter");
  // Settings is one form: the catalogue's buttons and its search box must not save it
  await expect(page.getByText("Đã lưu cài đặt.")).toHaveCount(0);
  await settings.locator("li button").first().click();
  await expect(page.getByRole("dialog").getByRole("img", { name: /Nữ · vest/ })).toBeVisible();
  await page.screenshot({ path: "test-results/office-assets-open.png" });
  expect(errors).toEqual([]);
});

test("ambience: four menus change the light, the yard and the decorations without a rebuild", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem("office.map", "strip");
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
    await page.locator(`#of-${menu} .dd-btn`).click();
    await page.locator(`#of-${menu}-menu`).getByRole("option", { name: option, exact: true }).click(); // "Tự động" carries the same word as a hint
  };
  // the stored choices come back; the menus offer "Auto" first, and no snow in summer
  expect(await amb()).toMatchObject({ season: "summer", time: "noon" });
  await expect(page.locator("#of-aSeason .dd-btn .v")).toHaveText("Hạ");
  await expect(page.locator("#of-aWeather [role=option]")).toHaveText([/^Tự động/, "Quang", "Nhiều mây", "Mưa", "Sương mù"]);
  const built = await world();
  // rain falls over the yard; a festival puts solid decorations in the lobby
  await pick("aWeather", "Mưa");
  await pick("aFest", "Giáng sinh");
  await pick("aTime", "Tối");
  expect(await amb()).toMatchObject({ weather: "rain", festival: "christmas", time: "night" });
  expect(await page.evaluate(() => (window as any).__walk.AMB.fx?.userData.kind)).toBe("rain");
  expect(await page.evaluate(() => (window as any).__walk.AMB.deco?.userData.festival)).toBe("christmas");
  // winter offers snow, and the yard trees lose their leaves
  await pick("aSeason", "Đông");
  await pick("aWeather", "Tuyết");
  expect(await amb()).toMatchObject({ season: "winter", weather: "snow" });
  expect(await page.evaluate(() => (window as any).__walk.AMB.fx?.userData.kind)).toBe("snow");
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
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("Meta+t");
    await page.getByRole("option", { name: "Claude" }).first().click();
  }
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk, null, { timeout: 60_000 });
  for (const map of ["strip", "loft", "pods"]) {
    await page.evaluate((m) => (window as any).__walk.setMap(m), map);
    await page.waitForFunction(
      (m) => {
        const w = (window as any).__walk;
        return w?.WK.map === m && w.PPL.total >= 3 && w.PPL.list.length === w.PPL.total;
      },
      map,
      { timeout: 120_000 },
    );
    const r = await page.evaluate(() => {
      const w = (window as any).__walk,
        WK = w.WK;
      w.walkSolids();
      // the floor plan as the player meets it: a circle of radius 0.38 against every solid rectangle
      const PR = 0.38,
        B = WK.bounds,
        free = (x: number, z: number) =>
          x > B.x0 &&
          x < B.x1 &&
          z > B.z0 &&
          z < B.z1 &&
          !WK.solids.some((s: any) => (x - Math.max(s.x0, Math.min(x, s.x1))) ** 2 + (z - Math.max(s.z0, Math.min(z, s.z1))) ** 2 < PR * PR),
        zoneAt = (x: number, z: number) => WK.zones.find((zn: any) => x >= zn.x0 && x <= zn.x1 && z >= zn.z0 && z <= zn.z1)?.name;
      WK.pmRoom.updateMatrixWorld(true);
      const start = WK.pmRoom.localToWorld((WK.pmSpawn ?? new w.THREE.Vector3(0.1, 0, 1.35)).clone());
      // every cell the player can walk to from the start, on a 0.25 grid
      const step = 0.25,
        seen = new Set<string>(),
        queue: [number, number][] = [[Math.round(start.x / step), Math.round(start.z / step)]];
      seen.add(queue[0].join());
      while (queue.length) {
        const [i, j] = queue.pop()!;
        for (const [di, dj] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const k = [i + di, j + dj].join();
          if (!seen.has(k) && free((i + di) * step, (j + dj) * step)) (seen.add(k), queue.push([i + di, j + dj]));
        }
      }
      const reached = (x: number, z: number) =>
        [-1, 0, 1].some((a) => [-1, 0, 1].some((b) => seen.has([Math.round(x / step) + a, Math.round(z / step) + b].join())));
      return {
        start: { free: free(start.x, start.z), zone: zoneAt(start.x, start.z) },
        unreached: w.walkCheckpoints().flatMap((c: any) => {
          const f = w.walkFree(c.x, c.z);
          return f && reached(f.x, f.z) ? [] : [c.name];
        }),
        astray: w.PPL.list
          .filter((it: any) => !it.data.helper && !it.inYard && !it.data.courier && !it.data.monitor && it.room)
          .flatMap((it: any) => {
            const p = it.ch.g.getWorldPosition(new w.THREE.Vector3());
            return zoneAt(p.x, p.z) === it.room ? [] : [`${it.data.name} in ${zoneAt(p.x, p.z)}, not ${it.room}`];
          }),
      };
    });
    expect(r.start, map).toEqual({ free: true, zone: expect.any(String) }); // a named zone (the row of rooms keeps its PM room in the lobby)
    expect(r.unreached, map).toEqual([]);
    expect(r.astray, map).toEqual([]);
  }
  expect(errors).toEqual([]);
});
