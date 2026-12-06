import { useMemo, useState, type CSSProperties } from "react";
import { motion } from "motion/react";
import { useHold, usePlayer } from "../context";
import { IconCheck, IconExport } from "../components/Icons";
import { paletteVars } from "../palettes";
import { cx } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

/** Choose which scenes to export. Nothing is shared until the person presses Export. */
export function ShareScene({ slide, anim }: SceneProps<"share">) {
  const { options } = slide.data;
  const { slides, exportSlides } = usePlayer();
  const [selected, setSelected] = useState<Set<string>>(() => new Set(options.filter((o) => o.defaultSelected).map((o) => o.slideId)));
  const [touched, setTouched] = useState(false);
  const [exported, setExported] = useState<number | null>(null);
  useHold(`share:${slide.id}`, touched);
  const paletteOf = useMemo(() => new Map(slides.map((s) => [s.id, s.palette])), [slides]);
  const ordered = options.map((o) => o.slideId).filter((id) => selected.has(id));

  const toggle = (id: string) => {
    setTouched(true);
    setExported(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const setAll = (on: boolean) => {
    setTouched(true);
    setExported(null);
    setSelected(on ? new Set(options.map((o) => o.slideId)) : new Set());
  };

  return (
    <div className={options.length > 6 ? "ww-share ww-share--dense" : "ww-share"} onPointerDown={() => setTouched(true)} onFocusCapture={() => setTouched(true)}>
      <Kicker>{slide.kicker}</Kicker>
      <motion.h2 className="ww-share__headline" {...enter(anim, 0.1)}>
        {slide.headline}
      </motion.h2>
      <motion.p className="ww-share__intro" {...enter(anim, 0.3)}>
        Only the scenes you tick are exported. Nothing is shared until you press Export.
      </motion.p>
      <motion.fieldset className="ww-share__set" data-ww-interactive="" {...enter(anim, 0.45)}>
        <legend className="ww-sr">Scenes to export</legend>
        <ul className="ww-share__list">
          {options.map((o) => {
            const on = selected.has(o.slideId);
            const pal = paletteOf.get(o.slideId);
            return (
              <li key={o.slideId}>
                <label className={cx("ww-share__opt", on && "ww-share__opt--on")}>
                  <input type="checkbox" className="ww-share__input" checked={on} onChange={() => toggle(o.slideId)} />
                  <span className="ww-share__thumb" style={(pal ? paletteVars(pal) : undefined) as CSSProperties | undefined} aria-hidden="true">
                    <span className="ww-share__thumbline" />
                    <span className="ww-share__thumbline ww-share__thumbline--short" />
                  </span>
                  <span className="ww-share__label">{o.label}</span>
                  <span className="ww-share__box" aria-hidden="true">
                    <IconCheck />
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </motion.fieldset>
      <motion.div className="ww-share__actions" data-ww-interactive="" {...enter(anim, 0.6)}>
        <button type="button" className="ww-btn ww-btn--plain" onClick={() => setAll(selected.size < options.length)}>
          {selected.size < options.length ? "Select all" : "Clear all"}
        </button>
        <button
          type="button"
          className="ww-btn ww-btn--primary"
          disabled={ordered.length === 0}
          onClick={() => {
            exportSlides(ordered);
            setExported(ordered.length);
          }}
        >
          <IconExport />
          <span>Export selected ({ordered.length})</span>
        </button>
      </motion.div>
      <p className="ww-share__status" role="status">
        {exported !== null ? `Exporting ${exported} ${exported === 1 ? "scene" : "scenes"}.` : ""}
      </p>
    </div>
  );
}
