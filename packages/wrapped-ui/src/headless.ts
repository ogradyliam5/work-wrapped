/**
 * The same public API as the package root, without the stylesheet side effect.
 * Use this from Node (tests, server-side rendering, exporters) where importing a .css
 * file would fail, and load "@workwrapped/wrapped-ui/styles.css" yourself in the browser.
 */
export { WrappedPlayer, SCENE_DURATIONS } from "./WrappedPlayer";
export type { WrappedPlayerProps } from "./WrappedPlayer";
export { SceneRenderer, SCENES } from "./SceneRenderer";
export type { SceneRendererProps } from "./SceneRenderer";
export { PALETTES, PALETTE_IDS, paletteVars, contrastRatio } from "./palettes";
export { preloadPlayerFonts } from "./lib/fonts";
export type { PaletteTokens } from "./palettes";
export { sampleSlides, sampleEvidence } from "./fixtures/sample-slides";
