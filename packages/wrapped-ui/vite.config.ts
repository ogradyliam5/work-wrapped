import { fileURLToPath } from "node:url";

/**
 * Dev harness for the presentation engine.
 *
 *   npx vite --config packages/wrapped-ui/vite.config.ts      (from the repo root)
 *   pnpm --filter @workwrapped/wrapped-ui dev                  (equivalent)
 *
 * Then open http://localhost:5174/ . Query parameters:
 *   ?slide=4          start at slide index 4 (0-based)
 *   ?scene=circle     start at the first slide of that scene kind
 *   ?palette=lime     render every slide in one palette (palette QA)
 *   ?autoplay=0       disable auto-advance
 *   ?reduced=1        force reduced motion
 *   ?embedded=1       render inside a 420x760 box, as in an MCP Apps iframe / Teams tab
 *   ?mode=standard    processing mode label (analytics | standard | premium-cowork | premium-harness)
 *   ?gallery=1        every scene side by side, static final frames
 *   ?real=analytics   load real planner output from out/demo/slides.analytics.json (+ report evidence)
 *
 * The config deliberately imports nothing from "vite" so it resolves from any workspace
 * package; JSX is compiled by Vite's built-in transform (tsconfig "jsx": "react-jsx").
 */
export default {
  root: fileURLToPath(new URL("./dev", import.meta.url)),
  server: { port: 5174, strictPort: false, host: "127.0.0.1" },
  preview: { port: 5174 },
  clearScreen: false,
};
