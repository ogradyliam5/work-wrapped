import type { PaletteId } from "@workwrapped/schema";

export interface PaletteTokens {
  name: string;
  /** Base background (also the darkest/lightest stop of the scene gradient). */
  bg: string;
  /** Body text colour. AA (4.5:1) against bg and bg2. */
  fg: string;
  /** Hero colour for big numbers and display type. >= 3:1 against bg (large text). */
  accent: string;
  /** Secondary colour for shapes, charts and highlights. */
  accent2: string;
  /** Secondary text. AA (4.5:1) against bg. */
  muted: string;
}

/** Public palette tokens. Every scene can be rendered in every palette. */
export const PALETTES: Record<PaletteId, PaletteTokens> = {
  ember: { name: "Ember", bg: "#1E0833", fg: "#FFF1E6", accent: "#FF7A1A", accent2: "#FFB347", muted: "#C9A9DD" },
  voltage: { name: "Voltage", bg: "#0A0F9E", fg: "#FFFFFF", accent: "#5CF0FF", accent2: "#FFE45C", muted: "#C3CCFF" },
  lime: { name: "Lime", bg: "#C5F23A", fg: "#1A1260", accent: "#3B1FE0", accent2: "#FF5A36", muted: "#3A3570" },
  mono: { name: "Mono", bg: "#FFFFFF", fg: "#000000", accent: "#000000", accent2: "#8A8A8A", muted: "#474747" },
  coral: { name: "Coral", bg: "#FF6F61", fg: "#2A0614", accent: "#4A0A7A", accent2: "#FFE3EC", muted: "#521526" },
  aurora: { name: "Aurora", bg: "#04262B", fg: "#E9FFF9", accent: "#4DF5C8", accent2: "#C08CFF", muted: "#9FC9C4" },
  sunrise: { name: "Sunrise", bg: "#FFB13B", fg: "#2B0A1F", accent: "#5B0A3F", accent2: "#FFF4D6", muted: "#5A1B33" },
  midnight: { name: "Midnight", bg: "#070F2E", fg: "#EAF4FF", accent: "#33E1FF", accent2: "#8C7BFF", muted: "#A9B8DD" },
};

/** Internal extras that shape each palette's backdrop. Not part of the public contract. */
export const PALETTE_EXTRAS: Record<PaletteId, { bg2: string; scheme: "dark" | "light"; onAccent: string; onAccent2: string }> = {
  ember: { bg2: "#3D0F58", scheme: "dark", onAccent: "#1E0833", onAccent2: "#1E0833" },
  voltage: { bg2: "#1A3BE0", scheme: "dark", onAccent: "#0A0F9E", onAccent2: "#0A0F9E" },
  lime: { bg2: "#D9FA6E", scheme: "light", onAccent: "#FFFFFF", onAccent2: "#1A1260" },
  mono: { bg2: "#F1F1EE", scheme: "light", onAccent: "#FFFFFF", onAccent2: "#000000" },
  coral: { bg2: "#FF9AB5", scheme: "light", onAccent: "#FFE3EC", onAccent2: "#2A0614" },
  aurora: { bg2: "#1B0C3D", scheme: "dark", onAccent: "#04262B", onAccent2: "#04262B" },
  sunrise: { bg2: "#FF6F8E", scheme: "light", onAccent: "#FFF4D6", onAccent2: "#2B0A1F" },
  midnight: { bg2: "#13286E", scheme: "dark", onAccent: "#070F2E", onAccent2: "#070F2E" },
};

export const PALETTE_IDS = Object.keys(PALETTES) as PaletteId[];

/** CSS custom properties for a palette, applied inline on a scene or the ambient layer. */
export function paletteVars(id: PaletteId): Record<string, string> {
  const p = PALETTES[id] ?? PALETTES.ember;
  const x = PALETTE_EXTRAS[id] ?? PALETTE_EXTRAS.ember;
  return {
    "--ww-bg": p.bg,
    "--ww-bg2": x.bg2,
    "--ww-fg": p.fg,
    "--ww-accent": p.accent,
    "--ww-accent2": p.accent2,
    "--ww-muted": p.muted,
    "--ww-on-accent": x.onAccent,
    "--ww-on-accent2": x.onAccent2,
    colorScheme: x.scheme,
  };
}

/* ---------- WCAG contrast helpers (used by tests and dev tooling) ---------- */

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}
