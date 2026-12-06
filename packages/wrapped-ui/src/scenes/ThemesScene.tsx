import { motion } from "motion/react";
import { Kinetic } from "../components/Kinetic";
import { EASE_SNAP } from "../lib/cx";
import { Kicker, enter } from "./kit";
import type { SceneProps } from "./types";

type Trend = "rising" | "steady" | "fading" | "seasonal";

const TREND_TEXT: Record<Trend, string> = { rising: "rising", steady: "steady", fading: "fading", seasonal: "seasonal" };

function TrendGlyph({ trend }: { trend: Trend }) {
  const d =
    trend === "rising"
      ? "M2 22 L12 15 L19 18 L30 6 M23 6 H30 V13"
      : trend === "fading"
        ? "M2 6 L12 13 L19 10 L30 22 M23 22 H30 V15"
        : trend === "seasonal"
          ? "M2 14 C6 4 10 4 14 14 S22 24 26 14 S30 8 30 8"
          : "M2 14 H30";
  return (
    <svg className={`ww-themes__trend ww-themes__trend--${trend}`} viewBox="0 0 32 28" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/**
 * A stack of words, each set at the size and width of how much it came up.
 * Alternating alignment and stretch make it feel like a printed type specimen in motion.
 */
export function ThemesScene({ slide, anim }: SceneProps<"themes">) {
  const themes = [...slide.data.themes].sort((a, b) => b.weight - a.weight).slice(0, 7);
  const max = Math.max(0.0001, ...themes.map((t) => t.weight));
  return (
    <div className="ww-themes">
      <Kicker>{slide.kicker}</Kicker>
      <Kinetic as="h2" className="ww-themes__headline" text={slide.headline} anim={anim} delay={0.1} />
      <ol className="ww-themes__stack">
        {themes.map((t, i) => {
          const rel = t.weight / max;
          const longest = Math.max(4, t.label.length);
          // Bigger themes get bigger, more condensed type; the size is capped so the word
          // plus its trend marker always fits the column.
          const stretch = 100 - rel * 22;
          const size = Math.min(6.5 + rel * 13.5, 68 / (longest * 0.56 * (stretch / 100)));
          const right = i % 2 === 1;
          return (
            <motion.li
              key={t.id}
              className={right ? "ww-themes__row ww-themes__row--right" : "ww-themes__row"}
              initial={anim ? { x: right ? "40%" : "-40%", opacity: 0 } : false}
              animate={{ x: "0%", opacity: 1 }}
              transition={{ delay: 0.5 + i * 0.18, duration: 0.9, ease: EASE_SNAP }}
            >
              <span className="ww-themes__word" style={{ fontSize: `${size.toFixed(2)}cqw`, fontStretch: `${stretch.toFixed(0)}%`, fontWeight: Math.round(500 + rel * 300) }}>
                {t.label}
              </span>
              <span className="ww-themes__meta">
                <TrendGlyph trend={t.trend} />
                <span className="ww-themes__trendtext">{TREND_TEXT[t.trend]}</span>
              </span>
            </motion.li>
          );
        })}
      </ol>
      <motion.p className="ww-themes__note" {...enter(anim, 2.2, { opacity: 0 })}>
        Bigger words came up more often.
      </motion.p>
    </div>
  );
}
