import { cpSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
// @ts-expect-error type error without @types/node package
import process from "node:process";

const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      // Settings › Screens (IKE-254): the screens canvas is plain files in docs/design; the dev server serves them, a build copies them.
      name: "copy-screens-canvas",
      apply: "build",
      closeBundle: () => cpSync("docs/design", "dist/docs/design", { recursive: true }),
    },
    // Test only: an e2e run on a runner that is not macOS sets IKT_E2E_FAKE_MAC=1, so that the app, which picks its shortcuts from
    // navigator.platform, reads as on macOS. The dev server only: a build never has it.
    process.env.IKT_E2E_FAKE_MAC === "1" && {
      name: "e2e-fake-mac",
      apply: "serve",
      transformIndexHtml: {
        order: "post",
        handler: () => [
          { tag: "script", injectTo: "head-prepend", children: 'Object.defineProperty(Navigator.prototype, "platform", { get: () => "MacIntel" });' },
        ],
      },
    },
  ],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },

  // Options for `tauri dev` and `tauri build`.
  // 1. Keep Vite output from hiding Rust errors.
  clearScreen: false,
  // 2. Tauri expects a fixed port. Fail if it is taken.
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. Vite should not watch src-tauri. Nor docs and Markdown: Tailwind scans them, so writing a spec would reload the page under a running test.
      ignored: ["**/src-tauri/**", "**/docs/**", "**/*.md"],
    },
  },
});
