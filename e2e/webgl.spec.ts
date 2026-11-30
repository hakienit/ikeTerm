import { expect, test } from "@playwright/test";
import { callsTo, installTauri } from "./mock";

// The other specs turn WebGL off. The real app renders with it, and its link canvas once sat above the Agents board.
test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });

test("with WebGL on, the Agents board's Open button reaches the tab", async ({ page }) => {
  await installTauri(page, { agents: { 4000: { status: "idle", sessionId: "a", name: null } } });
  await page.goto("/");
  await expect.poll(async () => (await callsTo(page, "pty_spawn")).length).toBeGreaterThan(0);
  await page.keyboard.press("Meta+t");
  await page.getByRole("option", { name: "Claude" }).first().click();
  const toggle = page.getByRole("group", { name: "Chế độ xem" });
  await toggle.getByRole("button", { name: "Agents" }).click();
  // The Agents view opens on the board; the rows are in the list.
  await page.getByRole("button", { name: /^Danh sách/ }).click();
  await page.getByTestId("agent-row").click({ timeout: 5000 });
  await page.getByRole("button", { name: /^Mở / }).click({ timeout: 5000 });
  await expect(page.getByTestId("agent-row")).toHaveCount(0);
  await expect(toggle.getByRole("button", { name: "Terminal" })).toHaveAttribute("aria-pressed", "true");
});
