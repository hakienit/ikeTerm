import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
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
