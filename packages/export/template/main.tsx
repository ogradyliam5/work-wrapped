/**
 * Portable WorkWrapped player.
 *
 * Renders the share bundle embedded in this very file, read-only and fully offline:
 * no network calls, no evidence, no links, no export/review actions.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { WrappedPlayer } from "@workwrapped/wrapped-ui";
import { readEmbeddedBundleLoose } from "../src/island";

function Empty() {
  return (
    <main style={{ display: "grid", placeItems: "center", height: "100%", padding: 24, textAlign: "center" }}>
      <div>
        <h1 style={{ fontSize: 20, margin: "0 0 8px" }}>No WorkWrapped story in this file</h1>
        <p style={{ opacity: 0.75, margin: 0 }}>This is the portable template. Export a story from WorkWrapped to fill it.</p>
      </div>
    </main>
  );
}

const bundle = readEmbeddedBundleLoose(document);
const reducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const root = createRoot(document.getElementById("root")!);

root.render(
  <StrictMode>
    {bundle && bundle.slides.length > 0 ? (
      <WrappedPlayer slides={bundle.slides} autoAdvance={!reducedMotion} reducedMotion={reducedMotion} />
    ) : (
      <Empty />
    )}
  </StrictMode>,
);
