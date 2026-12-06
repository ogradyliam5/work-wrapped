import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "./",
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  build: {
    outDir: "dist",
    sourcemap: true,
    chunkSizeWarningLimit: 1500,
    // redirect.html is the sign-in redirect URI (see src/lib/auth.ts).
    rolldownOptions: { input: { main: "index.html", redirect: "redirect.html" } },
  },
});
