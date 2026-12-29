import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";
import { homedir } from "node:os";

// The cached Chromium may be an older revision than this Playwright expects. Use it if present.
const cached = `${homedir()}/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;

// E2E_PORT: a server of this run's own, for two checkouts that test at the same time. On the shared port the tests of one read the pages of the other.
const port = process.env.E2E_PORT;
const url = `http://localhost:${port ?? 1420}`;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  reporter: "list",
  // The macOS CI runner is several times slower than a dev machine; a test that times out there gets two more tries.
  retries: process.env.CI ? 2 : 0,
  use: {
    baseURL: url,
    // The tests read Vietnamese labels. A test of the system-language default sets its own locale.
    locale: "vi-VN",
    launchOptions: {
      executablePath: existsSync(cached) ? cached : undefined,
      args: ["--disable-gpu", "--disable-webgl"],
    },
  },
  // Without E2E_PORT: reuses `npm run tauri dev`'s Vite server when it is running.
  webServer: { command: port ? `npm run dev -- --port ${port}` : "npm run dev", url, reuseExistingServer: !port },
});
