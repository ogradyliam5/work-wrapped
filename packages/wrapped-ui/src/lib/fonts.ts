/**
 * Starts downloading the player's bundled fonts (the Latin subsets) before a story opens, so its
 * first scene doesn't paint in a fallback face and then lay itself out again when they arrive.
 * Needs the stylesheet to be loaded; resolves (never rejects) once the fonts are ready.
 */
export function preloadPlayerFonts(): Promise<void> {
  if (typeof document === "undefined" || typeof document.fonts?.load !== "function") return Promise.resolve();
  return Promise.all([document.fonts.load('700 16px "WW Bricolage"'), document.fonts.load('700 16px "WW Unbounded"')]).then(
    () => undefined,
    () => undefined,
  );
}
