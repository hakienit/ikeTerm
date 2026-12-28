import { expect, test } from "@playwright/test";
import { isMacRun } from "./mac";
import { callsTo, installTauri, type Fake } from "./mock";

// IKE-399: a worktree's numbers and marks never vanish and are never cut, at any width of the sidebar. The disk size gives way first, as a
// whole; then the name; very large counts may shorten the name further, never themselves.

const NAMES = { "/r/app": "feature/a-long-branch-name-of-the-primary", "/w/app/t1": "feature/another-long-branch-name" };
const COUNTS = [
  ["±1 ↓2", 1, 0, 2, 44],
  ["±12 ↑12 ↓34", 12, 12, 34, 44],
  ["±120 ↑99 ↓134", 120, 99, 134, 24],
] as const;
const STATES = {
  ordinary: {},
  "no fetch": { noFetch: "N khong tu fetch" },
  refused: { changed: null, refused: "R khong doc duoc", noFetch: "N khong tu fetch" },
};

for (const [state, extra] of Object.entries(STATES))
  for (const disk of [true, false])
    for (const [label, changed, ahead, behind, floor] of COUNTS)
      test(`AC18 the row, ${state}, ${state === "refused" ? label.slice(label.indexOf(" ") + 1) : label}, ${disk ? "with" : "without"} disk size: numbers and marks are whole from 240 to 440 px`, async ({
        page,
      }) => {
        // a refused folder has no count of changed files: its row draws the ahead and behind only
        const status = { changed, ahead, behind, ...extra };
        const paths = Object.keys(NAMES) as (keyof typeof NAMES)[];
        await installTauri(page, {
          worktrees: paths.map((path, i) => ({ path, branch: NAMES[path], isMain: i === 0 })),
          worktreeStatus: Object.fromEntries(paths.map((p) => [p, status])),
          worktreeDisk: disk ? Object.fromEntries(paths.map((p) => [p, 12_345_678_901])) : {},
        } as Fake);
        await page.goto("/");
        await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
        const aside = page.locator("aside").first();
        const numbers = aside.getByTitle("File đã đổi, commit ahead/behind upstream");
        await expect(numbers).toHaveCount(2, { timeout: 10_000 });
        await expect(aside.getByTitle(/^Dung lượng thư mục/)).toHaveCount(disk ? 2 : 0, { timeout: 10_000 });

        const found = await aside.evaluate(
          (side, { names, marked }) => {
            const bad: string[] = [];
            let narrowest = Infinity;
            let diskShown = 0;
            for (let width = 240; width <= 440; width += 4) {
              (side as HTMLElement).style.width = `${width}px`;
              for (const name of names) {
                const button = [...side.querySelectorAll("button")].find((b) => b.textContent === name)!;
                const row = button.parentElement!;
                const o = row.getBoundingClientRect();
                const at = `${width}px ${name.slice(8, 12)}`;
                /** Inside the row, and what is drawn at both of its ends is itself: not clipped, not covered. */
                const whole = (e: Element) => {
                  const r = e.getBoundingClientRect();
                  if (!r.width || r.left < o.left - 0.5 || r.right > o.right + 0.5 || r.top < o.top - 0.5 || r.bottom > o.bottom + 0.5) return false;
                  return [r.left + 1, r.right - 1].every((x) => e.contains(document.elementFromPoint(x, r.top + r.height / 2)));
                };
                const num = row.querySelector('[title="File đã đổi, commit ahead/behind upstream"]')!;
                if (!whole(num)) bad.push(`${at}: the numbers are not whole`);
                const marks = [...row.querySelectorAll('[role="img"], button[aria-expanded]')];
                if (marks.length !== marked) bad.push(`${at}: ${marks.length} marks, not ${marked}`);
                if (!marks.every(whole)) bad.push(`${at}: a mark is not whole`);
                if ([...row.children].some((c) => c.getBoundingClientRect().right > o.right + 0.5)) bad.push(`${at}: past the edge`);
                const size = row.querySelector('[title^="Dung lượng thư mục"]');
                if (size) {
                  // whole, or wrapped below its one-line box: never a part of it
                  const [r, box] = [size.getBoundingClientRect(), size.parentElement!.getBoundingClientRect()];
                  if (r.width && r.top < box.bottom - 1) {
                    diskShown++;
                    if (!whole(size)) bad.push(`${at}: the disk size is cut`);
                  }
                }
                narrowest = Math.min(narrowest, button.getBoundingClientRect().width);
              }
            }
            return { bad, narrowest, diskShown };
          },
          { names: Object.values(NAMES), marked: state === "ordinary" ? 0 : 1 },
        );
        expect(found.bad).toEqual([]);
        expect(found.narrowest).toBeGreaterThanOrEqual(floor - 0.5);
      });

test("AC18 the row with a short name shows the disk size whole when there is room, and drops it as a whole when there is not", async ({ page }) => {
  await installTauri(page, {
    worktrees: [{ path: "/r/app", branch: "main", isMain: true }],
    worktreeStatus: { "/r/app": { changed: 1, ahead: 0, behind: 2, noFetch: "N khong tu fetch" } },
    worktreeDisk: { "/r/app": 12_345_678_901 },
  } as Fake);
  await page.goto("/");
  const aside = page.locator("aside").first();
  const size = aside.getByTitle(/^Dung lượng thư mục/);
  await expect(size).toHaveCount(1, { timeout: 10_000 });
  const shownAt = await size.evaluate((e) => {
    const side = e.closest("aside")!;
    const widths: number[] = [];
    for (let width = 240; width <= 440; width += 4) {
      side.style.width = `${width}px`;
      const [r, box] = [e.getBoundingClientRect(), e.parentElement!.getBoundingClientRect()];
      if (r.width && r.top < box.bottom - 1 && r.left >= box.left - 0.5 && r.right <= box.right + 0.5) widths.push(width);
      else if (r.width && r.top < box.bottom - 1) return [-1];
    }
    return widths;
  });
  expect(shownAt).toContain(440);
  expect(shownAt).not.toContain(240);
  expect(shownAt).not.toContain(-1);
});

// an agent that waits adds "cần bạn" to the row: the numbers and the mark still stay whole, inside the row
for (const [state, extra] of Object.entries(STATES))
  test(`AC18 the row, ${state}, with an agent that waits: the numbers and the mark are whole from 240 to 440 px`, async ({ page }) => {
    const waiting = { status: "waiting", sessionId: "a", name: null };
    await installTauri(page, {
      worktrees: [{ path: "/r/app", branch: NAMES["/r/app"], isMain: true }],
      worktreeStatus: { "/r/app": { changed: 12, ahead: 12, behind: 34, ...extra } },
      agents: { 4000: waiting, 4001: waiting },
    } as Fake);
    await page.goto("/");
    await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
    const aside = page.locator("aside").first();
    await aside.getByRole("button", { name: NAMES["/r/app"], exact: true }).click();
    await page.keyboard.press(`${isMacRun ? "Meta" : "Control"}+t`);
    await page.getByRole("option", { name: "Claude" }).first().click();
    const numbers = aside.getByTitle("File đã đổi, commit ahead/behind upstream");
    await expect(numbers).toHaveCount(1, { timeout: 10_000 });
    await expect(numbers.locator("xpath=..").getByText("cần bạn", { exact: true })).toBeVisible({ timeout: 10_000 });
    // the quick launch is gone: nothing lies over the sidebar
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const bad = await numbers.evaluate((num) => {
      const [row, side] = [num.parentElement!, num.closest("aside")!];
      const found: string[] = [];
      let narrowest = Infinity;
      for (let width = 240; width <= 440; width += 4) {
        side.style.width = `${width}px`;
        const o = row.getBoundingClientRect();
        if ([...row.children].some((c) => c.getBoundingClientRect().right > o.right + 0.5)) found.push(`${width}px: past the edge`);
        const name = [...row.querySelectorAll("button")].find((b) => b.textContent!.startsWith("feature/"))!;
        narrowest = Math.min(narrowest, name.getBoundingClientRect().width);
        for (const e of [num, ...row.querySelectorAll('[role="img"], button[aria-expanded]')]) {
          const r = e.getBoundingClientRect();
          if (!r.width || r.left < o.left - 0.5 || r.right > o.right + 0.5) found.push(`${width}px: ${e.getAttribute("title")} past the row`);
          else if (![r.left + 1, r.right - 1].every((x) => e.contains(document.elementFromPoint(x, r.top + r.height / 2))))
            found.push(`${width}px: ${e.getAttribute("title")} is cut`);
        }
      }
      return { found, narrowest };
    });
    expect(bad.found).toEqual([]);
  });

test("AC18 a refused row opens on both sentences and closes on the first", async ({ page }) => {
  await installTauri(page, {
    worktrees: [{ path: "/r/app", branch: "main", isMain: true }],
    worktreeStatus: { "/r/app": { changed: null, ahead: 1, behind: 0, refused: "R khong doc duoc", noFetch: "N khong tu fetch" } },
  } as Fake);
  await page.goto("/");
  const sentence = page.getByTestId("worktree-refused");
  const second = sentence.getByText("N khong tu fetch", { exact: true });
  await expect(sentence).toContainText("R khong doc duoc", { timeout: 10_000 });
  await expect(second).toHaveCount(0);
  await sentence.press("Enter");
  await expect(sentence).toHaveAttribute("aria-expanded", "true");
  await expect(second).toBeVisible();
  await expect(sentence).toContainText("R khong doc duoc");
  await sentence.press("Enter");
  await expect(second).toHaveCount(0);
});
