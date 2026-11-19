import base from "./playwright.config";
import { defineConfig } from "@playwright/test";

// Local runs on their own port: another worktree's dev server may hold 1420, and Playwright would test its code.
// PW_PORT gives a run a port of its own, so two runs can go side by side.
const port = Number(process.env.PW_PORT ?? 1431);
export default defineConfig({
  ...base,
  // and a results folder of its own: each run empties its folder at the start
  ...(process.env.PW_PORT && { outputDir: `test-results/port-${port}` }),
  use: { ...base.use, baseURL: `http://localhost:${port}` },
  webServer: { command: `npx vite --port ${port} --strictPort`, url: `http://localhost:${port}`, reuseExistingServer: false },
});
