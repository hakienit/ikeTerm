import base from "./playwright.config";
import { defineConfig } from "@playwright/test";

// Local runs on their own port: another worktree's dev server may hold 1420, and Playwright would test its code.
export default defineConfig({
  ...base,
  use: { ...base.use, baseURL: "http://localhost:1431" },
  webServer: { command: "npx vite --port 1431 --strictPort", url: "http://localhost:1431", reuseExistingServer: false },
});
