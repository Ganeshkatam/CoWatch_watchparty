import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { ThemeProvider } from "./theme/ThemeContext";
import { App } from "./App";
import "./theme/tokens.css";
import "./theme/components.css";
import "./styles.css";

const PRELOAD_RELOAD_KEY = "cowatch_admin_preload_reload";

// Safely recover once if a stale tab tries to fetch a replaced JS chunk during/after deploy.
window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  try {
    if (sessionStorage.getItem(PRELOAD_RELOAD_KEY) === window.location.pathname) return;
    sessionStorage.setItem(PRELOAD_RELOAD_KEY, window.location.pathname);
  } catch {
    // ignore storage errors
  }
  window.location.reload();
});

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ThemeProvider>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </ThemeProvider>
  </React.StrictMode>,
);
