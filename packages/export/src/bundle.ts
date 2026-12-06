import { ShareBundle, WrappedSlide, type WrappedReport } from "@workwrapped/schema";

/**
 * Share-safe projection of a report.
 *
 * Only slides the user explicitly selected AND that are marked shareable survive. Each
 * surviving slide is scrubbed of anything that points back into the user's tenant or
 * quotes someone else's words: evidence ids, excerpts/quotes, links, e-mail addresses,
 * and the "choose another defining achievement" alternatives list.
 */

/** Minimal report shape needed to build a bundle (a full WrappedReport satisfies it). */
export type ShareableReport = Pick<WrappedReport, "reportId" | "slides"> & {
  user: Pick<WrappedReport["user"], "firstName">;
  period: Pick<WrappedReport["period"], "label">;
};

export interface BuildShareBundleOptions {
  /** Clock override for deterministic output (tests). */
  now?: Date;
}

/** Scenes that are UI chrome rather than story content and never leave the app. */
const NEVER_SHARED_SCENES = new Set<WrappedSlide["scene"]>(["share"]);

/**
 * Object keys that are removed wherever they appear inside slide data. (Note: `mail` is NOT
 * stripped: it is a per-channel count in the connections scene. Addresses inside any string are
 * removed by scrubText instead.)
 */
const STRIPPED_KEYS = new Set([
  "evidenceIds",
  "evidence",
  "excerpt",
  "excerpts",
  "quote",
  "bodyPreview",
  "link",
  "links",
  "url",
  "href",
  "webLink",
  "webUrl",
  "email",
  "emails",
  "emailAddress",
  "upn",
]);

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const URL_RE = /\b(?:https?|ftp|mailto|tel|ms-[a-z]+):[^\s<>"')\]]+/gi;
const WWW_RE = /\bwww\.[^\s<>"')\]]+/gi;

/** Remove e-mail addresses and URLs from free text. */
export function scrubText(value: string): string {
  return value
    .replace(URL_RE, "")
    .replace(WWW_RE, "")
    .replace(EMAIL_RE, "[email removed]")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function scrubValue(value: unknown): unknown {
  if (typeof value === "string") return scrubText(value);
  if (Array.isArray(value)) return value.map(scrubValue);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if (STRIPPED_KEYS.has(key)) continue;
      out[key] = scrubValue(v);
    }
    return out;
  }
  return value;
}

/** Scrub one slide; returns undefined if it no longer satisfies the slide contract. */
export function sanitizeSlideForShare(slide: WrappedSlide): WrappedSlide | undefined {
  const { evidenceIds: _evidence, data, ...rest } = slide;
  let cleanData = scrubValue(data) as Record<string, unknown>;
  if (slide.scene === "defining-achievement") cleanData = { ...cleanData, alternatives: [] };
  const candidate = {
    ...(scrubValue(rest) as Record<string, unknown>),
    // Keep identifiers/enums exactly as they were (scrubbing never applies to them).
    id: slide.id,
    scene: slide.scene,
    palette: slide.palette,
    order: slide.order,
    provenance: slide.provenance,
    shareable: true,
    evidenceIds: [],
    data: cleanData,
  };
  const parsed = WrappedSlide.safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}

/** Build a bundle directly from slide data (used by sample generation and the web app). */
export function buildShareBundleFromSlides(
  input: { reportId: string; firstName: string; periodLabel: string; slides: readonly WrappedSlide[] },
  slideIds: readonly string[],
  options: BuildShareBundleOptions = {},
): ShareBundle {
  const selected = new Set(slideIds);
  const slides = [...input.slides]
    .filter((s) => selected.has(s.id) && s.shareable !== false && !NEVER_SHARED_SCENES.has(s.scene))
    .sort((a, b) => a.order - b.order)
    .map(sanitizeSlideForShare)
    .filter((s): s is WrappedSlide => s !== undefined)
    .map((s, i) => ({ ...s, order: i }));

  return ShareBundle.parse({
    schemaVersion: "1.0.0",
    reportId: input.reportId,
    createdAt: (options.now ?? new Date()).toISOString(),
    firstName: scrubText(input.firstName),
    periodLabel: scrubText(input.periodLabel),
    slides,
  });
}

/**
 * Build the share-safe bundle for the slides the user selected.
 * Unknown ids are ignored; non-shareable slides are dropped even when selected.
 */
export function buildShareBundle(
  report: ShareableReport,
  slideIds: readonly string[],
  options: BuildShareBundleOptions = {},
): ShareBundle {
  return buildShareBundleFromSlides(
    {
      reportId: report.reportId,
      firstName: report.user.firstName,
      periodLabel: report.period.label,
      slides: report.slides,
    },
    slideIds,
    options,
  );
}
