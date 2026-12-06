import type { ReactNode } from "react";
import { EASE_OUT } from "../lib/cx";

type Target = Record<string, string | number>;

const REST: Target = { opacity: 1, x: 0, y: 0, scale: 1, rotate: 0, scaleX: 1, scaleY: 1, filter: "blur(0px)" };

/** Entrance props for a motion element. When `anim` is false the element renders in its final state. */
export function enter(anim: boolean, delay = 0, from: Target = { opacity: 0, y: 24 }, duration = 0.7) {
  const to: Target = {};
  for (const k of Object.keys(from)) to[k] = REST[k] ?? 0;
  return {
    initial: anim ? from : false,
    animate: to,
    transition: { delay, duration, ease: EASE_OUT },
  } as const;
}

export function Kicker({ children, className }: { children?: ReactNode; className?: string }) {
  if (!children) return null;
  return <p className={className ? `ww-kicker ${className}` : "ww-kicker"}>{children}</p>;
}
