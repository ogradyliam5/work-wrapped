import type { ReactNode } from "react";
import { motion } from "motion/react";
import { arcPath, polar } from "../lib/paths";
import { EASE_IN_OUT } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

interface EmblemSpec {
  strokes: string[];
  fills?: ReactNode;
}

function emblem(id: string): EmblemSpec {
  switch (id) {
    case "builder":
      return { strokes: ["M30 168 H170 V128 H30 Z", "M48 128 H152 V88 H48 Z", "M66 88 H134 V48 H66 Z", "M100 48 V20"] };
    case "connector": {
      const pts = Array.from({ length: 6 }, (_, i) => polar(100, 100, 70, i * 60));
      return {
        strokes: [pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ") + " Z", ...pts.map(([x, y]) => `M100 100 L${x.toFixed(1)} ${y.toFixed(1)}`)],
        fills: (
          <>
            {pts.map(([x, y], i) => (
              <circle key={i} cx={x} cy={y} r={11} />
            ))}
            <circle cx={100} cy={100} r={16} />
          </>
        ),
      };
    }
    case "architect":
      return { strokes: ["M30 170 L100 40 L170 170 Z", "M58 118 H142", "M100 40 V170", arcPath(100, 40, 60, 140, 220), "M20 170 H180"] };
    case "explorer":
      return { strokes: ["M20 100 A80 80 0 1 1 180 100 A80 80 0 1 1 20 100", "M100 30 L114 100 L100 170 L86 100 Z", "M30 100 L100 86 L170 100 L100 114 Z"], fills: <path d="M100 30 L114 100 L86 100 Z" /> };
    case "problem-solver":
      return {
        strokes: [
          "M40 60 H80 C80 40 120 40 120 60 H160 V100 C180 100 180 140 160 140 V170 H120 C120 150 80 150 80 170 H40 V140 C60 140 60 100 40 100 Z",
        ],
      };
    case "collaborator":
      return { strokes: ["M25 85 A50 50 0 1 1 125 85 A50 50 0 1 1 25 85", "M75 85 A50 50 0 1 1 175 85 A50 50 0 1 1 75 85", "M50 128 A50 50 0 1 1 150 128 A50 50 0 1 1 50 128"] };
    case "orchestrator": {
      // A stave with notes climbing across it, and the conductor's sweep beneath.
      const notes: [number, number][] = [
        [48, 128],
        [82, 110],
        [116, 92],
        [150, 110],
      ];
      return {
        strokes: [
          ...[56, 74, 92, 110, 128].map((y) => `M14 ${y} H186`),
          ...notes.map(([x, y]) => `M${x + 11} ${y - 2} V${y - 52}`),
          "M59 76 L127 40 L161 58",
          "M28 176 L92 156",
        ],
        fills: (
          <>
            {notes.map(([x, y], i) => (
              <ellipse key={i} cx={x} cy={y} rx={13} ry={9.5} transform={`rotate(-22 ${x} ${y})`} />
            ))}
            <ellipse cx={28} cy={176} rx={10} ry={7} transform="rotate(-17 28 176)" />
          </>
        ),
      };
    }
    case "finisher":
      return {
        strokes: ["M50 180 V24", "M50 30 H160 V110 H50"],
        fills: (
          <>
            {Array.from({ length: 4 * 3 }, (_, i) => {
              const cx0 = i % 4;
              const cy0 = Math.floor(i / 4);
              return (cx0 + cy0) % 2 === 0 ? <rect key={i} x={50 + cx0 * 27.5} y={30 + cy0 * 26.7} width={27.5} height={26.7} /> : null;
            })}
          </>
        ),
      };
    default:
      return { strokes: ["M20 100 A80 80 0 1 1 180 100 A80 80 0 1 1 20 100", "M60 100 L88 128 L142 72"] };
  }
}

/** An emblem drawn line by line for the archetype, with the evidence for it underneath. */
export function WorkStyleScene({ slide, anim }: SceneProps<"work-style">) {
  const { archetypeId, label, description, basis } = slide.data;
  const spec = emblem(archetypeId);
  return (
    <div className="ww-style">
      <Kicker>{slide.kicker}</Kicker>
      <div className="ww-style__emblem" aria-hidden="true">
        <svg viewBox="0 0 200 200">
          {spec.fills && (
            <motion.g className="ww-style__fills" {...enter(anim, 1.6, { opacity: 0, scale: 0.6 })}>
              {spec.fills}
            </motion.g>
          )}
          {spec.strokes.map((d, i) => (
            <motion.path key={i} d={d} className="ww-style__stroke" initial={anim ? { pathLength: 0 } : false} animate={{ pathLength: 1 }} transition={{ delay: 0.3 + i * 0.22, duration: 1.1, ease: EASE_IN_OUT }} />
          ))}
        </svg>
      </div>
      <h2 className="ww-style__title">
        <span className="ww-sr">{slide.headline}</span>
        <motion.span aria-hidden="true" className="ww-style__label" initial={anim ? { opacity: 0, fontStretch: "75%", y: 20 } : false} animate={{ opacity: 1, fontStretch: "100%", y: 0 }} transition={{ delay: 1.2, duration: 1, ease: EASE_IN_OUT }}>
          {label}
        </motion.span>
      </h2>
      <motion.p className="ww-style__desc" {...enter(anim, 1.8)}>
        {description}
      </motion.p>
      {basis.length > 0 && (
        <motion.div className="ww-style__basis" {...enter(anim, 2.3)}>
          <p className="ww-style__basistitle">What this is based on</p>
          <ul>
            {basis.slice(0, 4).map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
          <p className="ww-style__caveat">It describes how you worked, not who you are.</p>
        </motion.div>
      )}
    </div>
  );
}
