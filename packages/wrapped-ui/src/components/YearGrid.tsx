import { memo } from "react";
import { cx } from "../lib/cx";

/** 5x7 pixel numerals: one row per weekday, so a year can be written in calendar days. */
const DIGITS: Record<string, string[]> = {
  "0": [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."],
  "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  "2": [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"],
  "3": ["#####", "...#.", "..#..", "...#.", "....#", "#...#", ".###."],
  "4": ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  "5": ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
  "6": ["..##.", ".#...", "#....", "####.", "#...#", "#...#", ".###."],
  "7": ["#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."],
  "8": [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  "9": [".###.", "#...#", "#...#", ".####", "....#", "...#.", ".##.."],
};

const COLS = 53;
const ROWS = 7;

function litCells(text: string): Set<string> {
  const chars = text.split("").filter((c) => DIGITS[c]);
  const width = chars.length * 5 + Math.max(0, chars.length - 1) * 2;
  const startCol = Math.max(0, Math.floor((COLS - width) / 2));
  const lit = new Set<string>();
  chars.forEach((c, ci) => {
    const rows = DIGITS[c]!;
    rows.forEach((row, r) => {
      row.split("").forEach((px, x) => {
        if (px === "#") lit.add(`${startCol + ci * 7 + x}:${r}`);
      });
    });
  });
  return lit;
}

export interface YearGridProps {
  /** Digits to spell in lit cells, e.g. "2026". */
  text?: string;
  anim: boolean;
  className?: string;
  /** Delay before the wave starts, in ms. */
  delayMs?: number;
}

/**
 * The WorkWrapped signature: a year of calendar days (53 weeks x 7 weekdays) with the
 * year itself written in lit days. Purely decorative; it never pretends to be data.
 */
export const YearGrid = memo(function YearGrid({ text = "", anim, className, delayMs = 0 }: YearGridProps) {
  const lit = litCells(text);
  const cell = 10;
  const gap = 3;
  const w = COLS * (cell + gap) - gap;
  const h = ROWS * (cell + gap) - gap;
  const rects = [];
  for (let c = 0; c < COLS; c++) {
    for (let r = 0; r < ROWS; r++) {
      const on = lit.has(`${c}:${r}`);
      const delay = delayMs + c * 16 + r * 22 + (on ? 380 : 0);
      rects.push(
        <rect
          key={`${c}-${r}`}
          x={c * (cell + gap)}
          y={r * (cell + gap)}
          width={cell}
          height={cell}
          rx={2.5}
          className={on ? "ww-yg__cell ww-yg__cell--on" : "ww-yg__cell"}
          style={anim ? { animationDelay: `${delay}ms` } : undefined}
        />,
      );
    }
  }
  return (
    <svg className={cx("ww-yg", anim && "ww-yg--anim", className)} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" focusable="false">
      {rects}
    </svg>
  );
});
