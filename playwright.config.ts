import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";
import { homedir } from "node:os";

// The cached Chromium may be an older revision than this Playwright expects. Use it if present.
const cached = `${homedir()}/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  reporter: "list",
  use: {
    baseURL: "http://localhost:1420",
    launchOptions: {
      executablePath: existsSync(cached) ? cached : undefined,
      args: ["--disable-gpu", "--disable-webgl"],
    },
  },
  // Reuses `npm run tauri dev`'s Vite server when it is running.
  webServer: { command: "npm run dev", url: "http://localhost:1420", reuseExistingServer: true },
});
