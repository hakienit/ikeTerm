import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { applyLang } from "./lib/i18n";
import { applyDockIcon } from "./lib/logo";
import { applyTheme, currentThemeId } from "./lib/themes";

// Before the first render, so the app never flashes the default colors.
applyTheme(currentThemeId());
applyDockIcon(currentThemeId());
applyLang();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
