// Generates the Teams / Microsoft 365 app icons from the WorkWrapped brand mark
// (apps/web/src/components/Brand.tsx: marigold rounded square, ultramarine "W" stroke).
//
//   node deploy/teams-app/generate-icons.mjs
//
// Writes color.png (192x192, full colour) and outline.png (32x32, white on transparent) next to
// this script. The PNGs are committed; re-run only when the brand changes.
import { Resvg } from "@resvg/resvg-js";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const MARIGOLD = "#FFB020";
const ULTRAMARINE = "#2A27D6";
const W_PATH = "M7 10l4 13 5-9 5 9 4-13";

// Colour icon: the brand mark at 192 px. The "W" spans ~110 px, inside Teams' recommended
// central safe area, and the rounded square matches the web app's wordmark.
const color = `<svg xmlns="http://www.w3.org/2000/svg" width="192" height="192" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="8" fill="${MARIGOLD}"/>
  <path d="${W_PATH}" stroke="${ULTRAMARINE}" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

// Outline icon: Teams requires white (#FFFFFF) on a transparent background, 32x32.
const outline = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
  <rect x="1" y="1" width="30" height="30" rx="7" fill="none" stroke="#FFFFFF" stroke-width="2"/>
  <path d="${W_PATH}" stroke="#FFFFFF" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

function render(svg, size, file) {
  const png = new Resvg(svg, { fitTo: { mode: "width", value: size }, background: "rgba(0,0,0,0)" }).render().asPng();
  writeFileSync(join(here, file), png);
  console.log(`wrote ${file} (${size}x${size}, ${png.length} bytes)`);
}

render(color, 192, "color.png");
render(outline, 32, "outline.png");
