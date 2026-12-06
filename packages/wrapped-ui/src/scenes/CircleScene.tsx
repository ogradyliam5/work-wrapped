import { useMemo } from "react";
import { motion } from "motion/react";
import { firstName, networkLayout } from "../lib/force";
import { formatNumber } from "../lib/format";
import { EASE_OUT } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

/** A force-laid constellation of collaborators orbiting "you", grouped by community. */
export function CircleScene({ slide, anim }: SceneProps<"circle">) {
  const { collaboratorCount, nodes, edges, communities } = slide.data;
  const communityIds = communities.map((c) => c.id);
  // Memoised per slide and usually already computed in idle time before this scene mounts (lib/prepare.ts).
  const layout = useMemo(() => networkLayout(nodes, edges, communityIds, 1000), [nodes, edges, communityIds.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const c = layout.size / 2;
  const shown = layout.nodes.length;

  return (
    <div className="ww-circle">
      <div className="ww-circle__head">
        <Kicker>{slide.kicker}</Kicker>
        <motion.h2 className="ww-circle__headline" {...enter(anim, 0.1)}>
          {slide.headline}
        </motion.h2>
      </div>
      <div className="ww-circle__net">
        <svg viewBox={`0 0 ${layout.size} ${layout.size}`} role="img" aria-label={`Network of ${formatNumber(collaboratorCount)} collaborators${shown < collaboratorCount ? `, the closest ${shown} shown` : ""}, grouped into ${communities.length} groups.`}>
          <g className="ww-circle__rings">
            {layout.rings.map((r, i) => (
              <motion.circle key={r} cx={c} cy={c} r={r} className="ww-circle__ring" {...enter(anim, 0.2 + i * 0.12, { opacity: 0, scale: 0.6 })} />
            ))}
          </g>
          <g className="ww-circle__orbit">
            {layout.edges.map((e, i) => (
              <motion.line
                key={`${e.a.id}-${e.b.id}`}
                x1={e.a.x}
                y1={e.a.y}
                x2={e.b.x}
                y2={e.b.y}
                className="ww-circle__edge"
                style={{ strokeWidth: 1.5 + e.w * 3 }}
                initial={anim ? { pathLength: 0, opacity: 0 } : false}
                animate={{ pathLength: 1, opacity: 0.12 + e.w * 0.3 }}
                transition={{ delay: 1.6 + i * 0.02, duration: 0.8, ease: EASE_OUT }}
              />
            ))}
            {layout.nodes.map((n, i) => (
              <line key={`spoke-${n.id}`} x1={c} y1={c} x2={n.x} y2={n.y} className="ww-circle__spoke" style={{ opacity: anim ? undefined : 0.18 + n.w * 0.25, animationDelay: anim ? `${1.2 + i * 0.04}s` : undefined }} />
            ))}
            {layout.nodes.map((n, i) => (
              <motion.g
                key={n.id}
                className={`ww-circle__node ww-c${n.communityIndex % 5}`}
                initial={anim ? { x: c - n.x, y: c - n.y, scale: 0.2, opacity: 0 } : false}
                animate={{ x: 0, y: 0, scale: 1, opacity: 1 }}
                transition={{ delay: 0.5 + n.ring * 0.22 + i * 0.025, type: "spring", stiffness: 70, damping: 13 }}
              >
                <circle cx={n.x} cy={n.y} r={n.r} />
              </motion.g>
            ))}
            {/* Labels sit on their own layer so no node can cover a name. */}
            {layout.nodes
              .filter((n) => n.labelled)
              .map((n, i) => (
                <motion.text
                  key={`label-${n.id}`}
                  x={n.labelSide === "right" ? n.x + n.r + 10 : n.labelSide === "left" ? n.x - n.r - 10 : n.x}
                  y={n.labelSide === "above" ? n.y - n.r - 30 : n.labelSide === "below" ? n.y + n.r + 30 : n.y}
                  textAnchor={n.labelSide === "right" ? "start" : n.labelSide === "left" ? "end" : "middle"}
                  dominantBaseline="central"
                  className="ww-circle__label"
                  {...enter(anim, 1.5 + i * 0.08, { opacity: 0 }, 0.5)}
                >
                  {firstName(n.label)}
                </motion.text>
              ))}
          </g>
          <motion.g {...enter(anim, 0.2, { opacity: 0, scale: 0.4 })}>
            <circle cx={c} cy={c} r={64} className="ww-circle__you" />
            <text x={c} y={c} textAnchor="middle" dominantBaseline="central" className="ww-circle__youlabel">
              You
            </text>
          </motion.g>
        </svg>
      </div>
      <div className="ww-circle__foot">
        {shown < collaboratorCount && (
          <motion.p className="ww-circle__note" {...enter(anim, 2.4, { opacity: 0 })}>
            Your closest {shown} of {formatNumber(collaboratorCount)} are shown
          </motion.p>
        )}
        <ul className="ww-circle__legend">
          {communities.map((cm, i) => (
            <motion.li key={cm.id} {...enter(anim, 2.0 + i * 0.12, { opacity: 0, x: -10 })}>
              <span className={`ww-circle__swatch ww-c${i % 5}`} aria-hidden="true" />
              <span className="ww-circle__clabel">{cm.label}</span>
              <span className="ww-circle__csize">{formatNumber(cm.size)}</span>
            </motion.li>
          ))}
        </ul>
      </div>
    </div>
  );
}
