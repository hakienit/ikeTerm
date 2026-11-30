import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";
import { homedir } from "node:os";

// The cached Chromium may be an older revision than this Playwright expects. Use it if present.
const cached = `${homedir()}/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  reporter: "list",
  // The macOS CI runner is several times slower than a dev machine; a test that times out there gets two more tries.
  retries: process.env.CI ? 2 : 0,
  use: {
    baseURL: "http://localhost:1420",
    // The tests read Vietnamese labels. A test of the system-language default sets its own locale.
    locale: "vi-VN",
    launchOptions: {
      executablePath: existsSync(cached) ? cached : undefined,
      args: ["--disable-gpu", "--disable-webgl"],
    },
  },
  // Reuses `npm run tauri dev`'s Vite server when it is running.
  webServer: { command: "npm run dev", url: "http://localhost:1420", reuseExistingServer: true },
});
