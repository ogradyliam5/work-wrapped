import { useEffect, useRef, type CSSProperties } from "react";
import { animate } from "motion/react";
import { decimalsOf, formatNumber } from "../lib/format";
import { cx, EASE_OUT } from "../lib/cx";

export interface CounterProps {
  value: number;
  /** Play the count-up. When false (inactive or reduced motion) the final value shows immediately. */
  anim: boolean;
  decimals?: number;
  delay?: number;
  duration?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
  style?: CSSProperties;
}

/**
 * Animated count-up. A hidden "ghost" copy of the final value reserves the width so
 * the layout never jitters, and screen readers only ever hear the final value.
 */
export function Counter({ value, anim, decimals, delay = 0, duration = 1.8, prefix = "", suffix = "", className, style }: CounterProps) {
  const d = decimals ?? decimalsOf(value);
  const final = `${prefix}${formatNumber(value, d)}${suffix}`;
  const start = `${prefix}${formatNumber(0, d)}${suffix}`;
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!anim) {
      setText(el, final);
      return;
    }
    setText(el, start);
    const controls = animate(0, value, {
      duration,
      delay,
      ease: EASE_OUT,
      onUpdate: (v) => {
        setText(el, `${prefix}${formatNumber(v, d)}${suffix}`);
      },
      onComplete: () => {
        setText(el, final);
      },
    });
    return () => controls.stop();
  }, [anim, value, d, delay, duration, prefix, suffix, final, start]);

  return (
    <span className={cx("ww-counter", className)} style={style}>
      <span className="ww-counter__ghost" aria-hidden="true">
        {final}
      </span>
      <span className="ww-counter__live" aria-hidden="true" ref={ref} data-final={final}>
        {anim ? start : final}
      </span>
      <span className="ww-sr">{final}</span>
    </span>
  );
}

/** Mutate the existing text node so React keeps ownership of it. */
function setText(el: HTMLElement, text: string) {
  const node = el.firstChild;
  if (node && node.nodeType === 3) node.nodeValue = text;
  else el.textContent = text;
}

/** Font-size hint so very long numbers still fit the stage width. */
export function megaStyle(text: string, maxCqw = 34, budgetCqw = 84, perChar = 0.78): CSSProperties {
  const chars = Math.max(1, text.replace(/[,.]/g, "").length + text.replace(/[^,.]/g, "").length * 0.35);
  const size = Math.min(maxCqw, budgetCqw / (chars * perChar));
  return { fontSize: `${size.toFixed(2)}cqw` };
}
