import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import App from "./App";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import "./index.css";
import { applyLang } from "./lib/i18n";
import { applyDockIcon } from "./lib/logo";
import { applyBackdrop } from "./lib/backdrop";
import { applyTheme, currentThemeId } from "./lib/themes";
import { applyUi } from "./lib/uiScale";

// Before the first render, so the app never flashes the default colors.
applyTheme(currentThemeId());
applyUi();
applyDockIcon(currentThemeId());
void applyBackdrop();
applyLang();

// After Cmd+R the old page's terminals still run in the backend. Kill them before any tab spawns its own.
// Commands run in order on the main thread, so this lands before the first pty_spawn.
invoke("pty_kill_all").catch(console.error);

// The WebView's own menu (Reload, Inspect Element) is not the app's. Text fields keep theirs for copy and paste.
document.addEventListener("contextmenu", (e) => {
  const el = e.target instanceof Element ? e.target : null;
  if (!el?.closest("input, textarea, [contenteditable='true']") || el.closest(".xterm")) e.preventDefault();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
);
