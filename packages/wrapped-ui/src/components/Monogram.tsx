import type { CSSProperties } from "react";
import { initials } from "../lib/format";
import { cx } from "../lib/cx";

const TONES = ["accent", "accent2", "fg"] as const;

export function Monogram({ name, index = 0, className, style }: { name: string; index?: number; className?: string; style?: CSSProperties }) {
  const tone = TONES[index % TONES.length]!;
  return (
    <span className={cx("ww-mono", `ww-mono--${tone}`, className)} style={style} aria-hidden="true">
      {initials(name)}
    </span>
  );
}
