import { Fragment, type CSSProperties, type ElementType } from "react";
import { motion } from "motion/react";
import { cx, EASE_SNAP } from "../lib/cx";

export interface KineticProps {
  text: string;
  as?: ElementType;
  className?: string;
  anim: boolean;
  delay?: number;
  stagger?: number;
  /** rise: words slide up out of a mask. stretch: words grow from condensed to full width. drop: words fall in with a tilt. */
  mode?: "rise" | "stretch" | "drop";
  style?: CSSProperties;
  id?: string;
}

/**
 * Kinetic headline. Screen readers get the plain sentence; the animated word pieces are hidden from them.
 */
export function Kinetic({ text, as: Tag = "h2", className, anim, delay = 0, stagger = 0.055, mode = "rise", style, id }: KineticProps) {
  const words = text.split(/\s+/).filter(Boolean);
  return (
    <Tag className={cx("ww-kinetic", `ww-kinetic--${mode}`, className)} style={style} id={id}>
      <span className="ww-sr">{text}</span>
      <span aria-hidden="true" className="ww-kinetic__vis">
        {words.map((w, i) => (
          <Fragment key={`${i}-${w}`}>
            <span className="ww-kinetic__mask">
              <motion.span
                className="ww-kinetic__word"
                initial={anim ? initialFor(mode) : false}
                animate={finalFor(mode)}
                transition={{ delay: delay + i * stagger, duration: mode === "stretch" ? 1.1 : 0.75, ease: EASE_SNAP }}
              >
                {w}
              </motion.span>
            </span>
            {i < words.length - 1 ? " " : null}
          </Fragment>
        ))}
      </span>
    </Tag>
  );
}

function initialFor(mode: KineticProps["mode"]) {
  switch (mode) {
    case "stretch":
      return { opacity: 0, fontStretch: "75%", letterSpacing: "-0.04em" };
    case "drop":
      return { y: "-120%", rotate: -8, opacity: 0 };
    default:
      return { y: "115%", rotate: 3 };
  }
}

function finalFor(mode: KineticProps["mode"]) {
  switch (mode) {
    case "stretch":
      return { opacity: 1, fontStretch: "100%", letterSpacing: "-0.02em" };
    case "drop":
      return { y: "0%", rotate: 0, opacity: 1 };
    default:
      return { y: "0%", rotate: 0 };
  }
}
