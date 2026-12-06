import type { CSSProperties } from "react";
import { motion } from "motion/react";
import { Counter, megaStyle } from "../components/Counter";
import { Kinetic } from "../components/Kinetic";
import { formatNumber, splitHeadline } from "../lib/format";
import { cx, EASE_SNAP } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

type Data = SceneProps<"files">["slide"]["data"];

/** At most this many tiles: 12 across, 4 rows. Larger totals are drawn to scale. */
const TILE_MAX = 48;
const COLS = 12;
const TONES = ["ww-tone-a", "ww-tone-b", "ww-tone-c", "ww-tone-e"] as const;

interface Group {
  label: string;
  value: number;
  tone: string;
  tiles: number;
}

/** Top three families by name; everything else (including "other") shares the fourth swatch. */
function groupsOf(data: Data, tiles: number): Group[] {
  const named = data.families.filter((f) => f.family !== "other" && f.value > 0);
  const rest = data.families.filter((f) => !named.slice(0, 3).includes(f)).reduce((a, f) => a + f.value, 0);
  const groups = named.slice(0, 3).map((f) => ({ label: f.label, value: f.value }));
  if (rest > 0) groups.push({ label: named.length > 3 ? "Other types" : "Other", value: rest });
  const sum = groups.reduce((a, g) => a + g.value, 0);
  if (sum === 0) return [];
  // Largest-remainder allocation, so the tiles add up exactly; every group keeps at least one tile.
  const exact = groups.map((g) => (g.value / sum) * tiles);
  const alloc = exact.map((x) => Math.max(1, Math.floor(x)));
  let left = tiles - alloc.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; left > 0 && k < order.length; k++, left--) alloc[order[k]![1]]!++;
  for (let i = alloc.length - 1; left < 0 && i >= 0; i--) {
    while (left < 0 && alloc[i]! > 1) {
      alloc[i]!--;
      left++;
    }
  }
  return groups.map((g, i) => ({ ...g, tone: TONES[i] ?? "ww-tone-e", tiles: alloc[i]! }));
}

/** The big number, pulled out of the headline ("455+ files created or edited") so it is read once. */
function Hero({ headline, total, bound, anim }: { headline: string; total: number; bound: Data["bound"]; anim: boolean }) {
  const prefix = bound === "estimate" ? "~" : "";
  const suffix = bound === "lower-bound" ? "+" : "";
  const text = `${prefix}${formatNumber(total)}${suffix}`;
  const counter = (
    <Counter value={total} prefix={prefix} suffix={suffix} anim={anim} delay={0.35} duration={1.8} className="ww-mega ww-files__num" style={megaStyle(text, 27)} />
  );
  const split = splitHeadline(headline, total);
  if (!split) {
    // The headline uses a locale format the splitter can't find: show it whole, with the number as decoration.
    return (
      <div className="ww-files__hero">
        <span aria-hidden="true" className="ww-files__numwrap">
          {counter}
        </span>
        <Kinetic as="h2" className="ww-files__words" text={headline} anim={anim} delay={0.2} />
      </div>
    );
  }
  const before = prefix && split.before.endsWith(prefix) ? split.before.slice(0, -prefix.length).trim() : split.before;
  const after = suffix && split.after.startsWith(suffix) ? split.after.slice(suffix.length).trim() : split.after;
  return (
    <h2 className="ww-files__hero">
      <span className="ww-sr">{headline}</span>
      {before && (
        <motion.span aria-hidden="true" className="ww-files__words" initial={anim ? { opacity: 0, y: 14 } : false} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15, duration: 0.6, ease: EASE_SNAP }}>
          {before}
        </motion.span>
      )}
      <span aria-hidden="true" className="ww-files__numwrap">
          {counter}
        </span>
      {after && (
        <motion.span aria-hidden="true" className="ww-files__words" initial={anim ? { opacity: 0, y: 18 } : false} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1.1, duration: 0.7, ease: EASE_SNAP }}>
          {after}
        </motion.span>
      )}
    </h2>
  );
}

/**
 * A stack of file tiles, coloured by file type, that assembles row by row from the bottom.
 * Tiles are plain elements animated by CSS (one keyframe, staggered by inline delay), so
 * mounting the scene stays cheap however many files there were.
 */
export function FilesScene({ slide, anim }: SceneProps<"files">) {
  const { total, bound, facts } = slide.data;
  const tiles = Math.max(1, Math.min(TILE_MAX, total));
  const perTile = total / tiles;
  const groups = groupsOf(slide.data, tiles);
  const tones = groups.length ? groups.flatMap((g) => Array.from({ length: g.tiles }, () => g.tone)) : Array.from({ length: tiles }, () => TONES[0]);
  const rows = Math.ceil(tiles / COLS);
  const mark = bound === "lower-bound" ? "+" : "";
  const described = groups.length
    ? `${formatNumber(total)}${mark} files by type: ${groups.map((g) => `${g.label} ${formatNumber(g.value)}${mark}`).join(", ")}`
    : `${formatNumber(total)}${mark} files`;
  const perRounded = Math.round(perTile);
  const scale = perTile <= 1 ? "Each tile is one file" : perRounded <= 1 ? "Each tile is about one file" : `Each tile is about ${formatNumber(perRounded)} files`;

  return (
    <div className="ww-files">
      <Kicker>{slide.kicker}</Kicker>
      <Hero headline={slide.headline} total={total} bound={bound} anim={anim} />
      <div className="ww-files__stack">
        <div className={cx("ww-files__grid", anim && "ww-files__grid--anim")} role="img" aria-label={described}>
          {tones.map((tone, i) => {
            const row = Math.floor(i / COLS);
            const col = i % COLS;
            // Bottom row lands first, left to right, so the pile builds upwards.
            const step = (rows - 1 - row) * COLS + col;
            const style: CSSProperties | undefined = anim ? { animationDelay: `${600 + step * 22}ms` } : undefined;
            return <span key={i} className={cx("ww-files__tile", tone)} style={style} />;
          })}
        </div>
        <motion.p className="ww-files__scale" {...enter(anim, 1.5, { opacity: 0 })}>
          {scale}
        </motion.p>
      </div>
      {groups.length > 0 && (
        <ul className="ww-files__legend">
          {groups.map((g, i) => (
            <motion.li key={g.label} className="ww-files__key" {...enter(anim, 1.6 + i * 0.1, { opacity: 0, y: 10 })}>
              <span className={cx("ww-files__swatch", g.tone)} aria-hidden="true" />
              <span className="ww-files__keylabel">{g.label}</span>
              <span className="ww-files__keyvalue">
                {formatNumber(g.value)}
                {mark}
              </span>
            </motion.li>
          ))}
        </ul>
      )}
      {facts.length > 0 && (
        <ul className="ww-files__facts">
          {facts.map((f, i) => (
            <motion.li key={f} className="ww-files__fact" {...enter(anim, 2.1 + i * 0.25, { opacity: 0, x: -16 })}>
              {f}
            </motion.li>
          ))}
        </ul>
      )}
    </div>
  );
}
