import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { App } from "./App";
import { loadRuntimeConfig } from "./lib/config";

// Tenant settings (config.json) must be in place before anything reads `config`.
void loadRuntimeConfig().finally(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
