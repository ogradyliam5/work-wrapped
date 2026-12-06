import { cx } from "../lib/cx";

/**
 * WorkWrapped mark: a single calendar day, tied with a ribbon. The day is tilted
 * slightly, as if it has just been handed to you.
 */
export function BrandGlyph({ className }: { className?: string }) {
  return (
    <svg className={cx("ww-glyph", className)} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <g transform="rotate(-8 16 16)">
        <rect x="5" y="6" width="22" height="22" rx="5" className="ww-glyph__day" />
        <rect x="14" y="6" width="4" height="22" className="ww-glyph__ribbon" />
        <rect x="5" y="15" width="22" height="4" className="ww-glyph__ribbon" />
        <path d="M16 6c-2.5-4.5-7.5-4-6.8-1.2C9.8 7 13.5 6.6 16 6zM16 6c2.5-4.5 7.5-4 6.8-1.2C22.2 7 18.5 6.6 16 6z" className="ww-glyph__bow" />
      </g>
    </svg>
  );
}

export function Wordmark({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <span className={cx("ww-wordmark", compact && "ww-wordmark--compact", className)}>
      <BrandGlyph />
      <span className="ww-wordmark__text">
        Work<span className="ww-wordmark__w">Wrapped</span>
      </span>
    </span>
  );
}
