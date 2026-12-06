import { PaletteId, type SceneKind } from "@workwrapped/schema";
import { pickIndex } from "./copy";

export const PALETTES: readonly PaletteId[] = PaletteId.options;
/** Reserved for the defining-achievement reveal so it always looks like the big moment. */
const DEFINING_PALETTES: readonly PaletteId[] = ["ember", "mono"];
const ROTATION: readonly PaletteId[] = PALETTES.filter((p) => !DEFINING_PALETTES.includes(p));

const hashIndex = (s: string, n: number) => pickIndex(s, "palette", n);

/**
 * The summary's "signature" palette, derived from the year's top theme (or another anchor).
 * Drawn from the rotation set so the defining-achievement palettes stay special.
 */
export function signaturePalette(anchor: string): PaletteId {
  return ROTATION[hashIndex(`signature::${anchor.trim().toLowerCase()}`, ROTATION.length)] ?? "aurora";
}

/**
 * Deterministic palette per scene, seeded by report id + period.
 * - adjacent scenes never share a palette (we also avoid the one two slides back)
 * - defining-achievement is "ember" or "mono"; every other scene uses the remaining six
 * - summary uses the signature palette
 * - within those rules the least-used palette wins, so a story feels varied, with the
 *   seeded order breaking ties
 */
export function assignPalettes(scenes: readonly SceneKind[], seed: string, signature: PaletteId): PaletteId[] {
  const n = scenes.length;
  const fixed: Array<PaletteId | undefined> = scenes.map((s) => (s === "summary" ? signature : undefined));
  scenes.forEach((s, i) => {
    if (s !== "defining-achievement") return;
    const first = DEFINING_PALETTES[hashIndex(`${seed}::defining`, DEFINING_PALETTES.length)] ?? "ember";
    const other = first === "ember" ? "mono" : "ember";
    fixed[i] = [fixed[i - 1], fixed[i + 1]].includes(first) ? other : first;
  });

  const used = new Map<PaletteId, number>();
  const out: PaletteId[] = [];
  for (let i = 0; i < n; i++) {
    let chosen = fixed[i];
    if (!chosen) {
      const avoid = new Set<PaletteId | undefined>([out[i - 1], out[i - 2], fixed[i + 1]]);
      const start = hashIndex(`${seed}::${scenes[i]}`, ROTATION.length);
      let best: PaletteId | undefined;
      for (let k = 0; k < ROTATION.length; k++) {
        const cand = ROTATION[(start + k) % ROTATION.length]!;
        if (avoid.has(cand)) continue;
        if (!best || (used.get(cand) ?? 0) < (used.get(best) ?? 0)) best = cand;
      }
      chosen = best ?? ROTATION[start] ?? "aurora";
    }
    used.set(chosen, (used.get(chosen) ?? 0) + 1);
    out.push(chosen);
  }
  return out;
}
