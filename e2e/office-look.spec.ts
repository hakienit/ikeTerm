// Before/after previews for docs/office-graphics-plan.html. Skipped unless LOOK names a folder:
//   LOOK=docs/assets/office-graphics MAPS=company OFF=finish TAG=finish npx playwright test e2e/office-look.spec.ts
// For each map it writes <map>-<view>-<TAG>-plain.webp (the passes in OFF switched off) and <map>-<view>-<TAG>-post.webp
// (everything on), for the overview and the walk view, on a clear summer day at TIME (noon by default). MOVE=1 turns the
// walk camera a little between two frames, to show the motion blur.
import { writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { callsTo, installTauri } from "./mock";

test.use({ launchOptions: { args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] } });
test.use({ deviceScaleFactor: 2, viewport: { width: 1440, height: 1000 } });
test.skip(!process.env.LOOK, "LOOK=<folder> takes the previews");
test.setTimeout(300_000);

const MAPS = (process.env.MAPS ?? "company").split(","),
  OFF = (process.env.OFF ?? "ao,bloom,finish").split(","),
  TAG = process.env.TAG ?? "post",
  TIME = process.env.TIME ?? "noon",
  MOVE = !!process.env.MOVE;

test("previews", async ({ page }) => {
  await installTauri(page, { agents: { 4000: { status: "busy", sessionId: "a", name: null }, 4001: { status: "idle", sessionId: "b", name: null } } });
  await page.addInitScript(
    ([maps, time, weather]) => {
      localStorage.setItem("office.maps", JSON.stringify(maps));
      localStorage.setItem("office.ambience", JSON.stringify({ season: "summer", weather, time, festival: "none" }));
    },
    [MAPS, TIME, process.env.WEATHER ?? "clear"] as const,
  );
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.getByRole("group", { name: "Chế độ xem" }).getByRole("button", { name: "Office" }).click();
  await page.waitForFunction(() => (window as any).__walk?.WK.batch?.done, null, { timeout: 120_000 });
  for (const map of MAPS) {
    await page.evaluate((m) => (window as any).__walk.setMap(m), map);
    await page.waitForFunction((m) => (window as any).__walk.WK.map === m && (window as any).__walk.WK.batch?.done, map, { timeout: 120_000 });
    await page.waitForTimeout(3000); // the HDRI and the people
    for (const view of ["over", "walk"]) {
      await page.evaluate((on) => (window as any).__walk.setWalk(on), view === "walk");
      await page.waitForTimeout(2500);
      const shots: string[] = await page.evaluate(
        ([off, move]) => {
          const w = (window as any).__walk,
            P = w.post,
            cam = w.WK.on ? w.WK.cam : w.camera0,
            c = w.renderer.domElement,
            shot = (plain: boolean) => {
              for (const k of off) P[k].allowed = P[k].enabled = P[k].visible = !plain; // a light (gi) goes by visible
              if (move && cam.isPerspectiveCamera) {
                // a quick turn between two frames, for the motion blur
                P.draw(cam);
                cam.rotateY(-0.06);
                cam.updateMatrixWorld();
              }
              P.draw(cam);
              return c.toDataURL("image/webp", 0.9);
            },
            r = [shot(true), shot(false)];
          return r;
        },
        [OFF, MOVE] as const,
      );
      shots.forEach((u, i) => writeFileSync(`${process.env.LOOK}/${map}-${view}-${TAG}-${i ? "post" : "plain"}.webp`, Buffer.from(u.split(",")[1], "base64")));
    }
  }
});
