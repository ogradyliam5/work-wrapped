import { motion } from "motion/react";
import { Counter, megaStyle } from "../components/Counter";
import { Kinetic } from "../components/Kinetic";
import { evidenceForMoment, TentativeNote } from "../components/Honesty";
import { formatNumber, isTentative } from "../lib/format";
import { cx } from "../lib/cx";
import { enter, Kicker } from "./kit";
import type { SceneProps } from "./types";

type Item = SceneProps<"impact">["slide"]["data"]["items"][number];

function unitParts(q: NonNullable<Item["quantity"]>): { prefix: string; suffix: string; word: string } {
  const u = q.unit.trim();
  if (u === "%" || /^per\s?cent(age)?( points?)?$/i.test(u)) return { prefix: "", suffix: "%", word: "" };
  if (/^(gbp|£)$/i.test(u)) return { prefix: "£", suffix: "", word: "" };
  if (/^(usd|\$)$/i.test(u)) return { prefix: "$", suffix: "", word: "" };
  if (/^(eur|€)$/i.test(u)) return { prefix: "€", suffix: "", word: "" };
  if (/^[£$€¥]$/.test(u)) return { prefix: u, suffix: "", word: "" };
  return { prefix: "", suffix: "", word: u };
}

/** The source text, unless it only repeats the number ("40%" next to a giant 40%). */
function citation(q: NonNullable<Item["quantity"]>): string | undefined {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9.]/g, "").replace(/percent/g, "");
  const t = q.text.trim();
  if (!t || norm(t) === norm(`${q.value}${q.unit}`) || norm(t) === norm(String(q.value))) return undefined;
  return t;
}

/**
 * Outcomes, only as stated in the source. Numbers appear only when a document gave one;
 * every figure carries its citation underneath.
 */
export function ImpactScene({ slide, anim }: SceneProps<"impact">) {
  const items = slide.data.items.slice(0, 3);
  const withQty = items.filter((i) => i.quantity);
  const lead = withQty[0];
  const rest = items.filter((i) => i !== lead);
  return (
    <div className="ww-impact">
      <Kicker>{slide.kicker}</Kicker>
      <Kinetic as="h2" className="ww-impact__headline" text={slide.headline} anim={anim} delay={0.1} />
      {lead?.quantity && (
        <motion.div className={cx("ww-impact__lead", isTentative(lead.confidence) && "ww-impact--tentative")} {...enter(anim, 0.5, { opacity: 0, scale: 0.92 })}>
          <div className="ww-impact__figure">
            <Counter
              value={lead.quantity.value}
              anim={anim}
              delay={0.6}
              duration={1.8}
              prefix={unitParts(lead.quantity).prefix}
              suffix={unitParts(lead.quantity).suffix}
              className="ww-mega ww-impact__num"
              style={megaStyle(formatNumber(lead.quantity.value) + unitParts(lead.quantity).suffix, 30, 62)}
            />
            {unitParts(lead.quantity).word && <span className="ww-impact__unit">{unitParts(lead.quantity).word}</span>}
          </div>
          {citation(lead.quantity) && <p className="ww-impact__qtext">{citation(lead.quantity)}</p>}
          <h3 className="ww-impact__title">{lead.headline}</h3>
          {isTentative(lead.confidence) && <TentativeNote confidence={lead.confidence} evidenceIds={evidenceForMoment(lead, slide)} subject={lead.headline} />}
        </motion.div>
      )}
      <ul className="ww-impact__rest">
        {rest.map((it, i) => (
          <motion.li key={it.eventId} className={cx("ww-impact__item", isTentative(it.confidence) && "ww-impact--tentative")} {...enter(anim, 1.6 + i * 0.3, { opacity: 0, x: 24 })}>
            {it.quantity ? (
              <span className="ww-impact__mini">
                <Counter value={it.quantity.value} anim={anim} delay={1.7 + i * 0.3} duration={1.2} prefix={unitParts(it.quantity).prefix} suffix={unitParts(it.quantity).suffix} className="ww-impact__mininum" />
                {unitParts(it.quantity).word && <span className="ww-impact__miniunit">{unitParts(it.quantity).word}</span>}
              </span>
            ) : (
              <span className="ww-impact__spark" aria-hidden="true">
                <svg viewBox="0 0 40 40">
                  <path d="M20 2l4.5 13.5L38 20l-13.5 4.5L20 38l-4.5-13.5L2 20l13.5-4.5z" />
                </svg>
              </span>
            )}
            <span className="ww-impact__itemtext">
              <span className="ww-impact__itemtitle">{it.headline}</span>
              {it.quantity && citation(it.quantity) && citation(it.quantity) !== it.headline && <span className="ww-impact__itemsrc">{citation(it.quantity)}</span>}
              {isTentative(it.confidence) && <TentativeNote confidence={it.confidence} evidenceIds={evidenceForMoment(it, slide)} subject={it.headline} />}
            </span>
          </motion.li>
        ))}
      </ul>
    </div>
  );
}
