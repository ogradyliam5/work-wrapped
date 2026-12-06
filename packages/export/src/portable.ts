import { ShareBundle } from "@workwrapped/schema";
import { BUNDLE_ELEMENT_ID } from "./island";

export { BUNDLE_ELEMENT_ID };

/** Placeholder the template build leaves inside the data island. */
export const BUNDLE_PLACEHOLDER = "__WW_SHARE_BUNDLE__";
const TITLE_PLACEHOLDER = "__WW_TITLE__";

/** The exact data-island markup in the built template (matched as a whole, never the bare token). */
export const BUNDLE_ISLAND = `<script type="application/json" id="${BUNDLE_ELEMENT_ID}">${BUNDLE_PLACEHOLDER}</script>`;
const TITLE_ELEMENT = `<title>${TITLE_PLACEHOLDER}</title>`;

const LINE_SEPARATOR = String.fromCharCode(0x2028);
const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029);

/**
 * Serialise a value as JSON that is safe to embed inside an HTML <script> element.
 *
 * - every less-than sign becomes the JSON escape u003c (backslash-u), so neither `</script>` nor `<!--` can appear;
 * - `>` and `&` are escaped too (defence in depth for non-script contexts);
 * - U+2028 / U+2029 are escaped (they are line terminators in older JS parsers).
 *
 * The output is still valid JSON and `JSON.parse` returns the original value.
 */
export function escapeJsonForHtml(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .split(LINE_SEPARATOR)
    .join("\\u2028")
    .split(PARAGRAPH_SEPARATOR)
    .join("\\u2029");
}

export function escapeHtmlText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function countOf(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/** Replace a literal token without `String.replace` `$`-pattern semantics. */
function replaceLiteral(haystack: string, token: string, replacement: string): string {
  return haystack.split(token).join(replacement);
}

/**
 * Produce a self-contained, offline HTML file: the portable player template with the
 * (validated) share bundle embedded as an inert JSON data island.
 */
export function renderPortableHtml(bundle: ShareBundle, templateHtml: string): string {
  const valid = ShareBundle.parse(bundle);
  const islands = countOf(templateHtml, BUNDLE_ISLAND);
  if (islands !== 1) {
    throw new Error(`Portable template must contain exactly one share-bundle data island (found ${islands}).`);
  }
  const island = `<script type="application/json" id="${BUNDLE_ELEMENT_ID}">${escapeJsonForHtml(valid)}</script>`;
  let html = replaceLiteral(templateHtml, BUNDLE_ISLAND, island);
  const title = escapeHtmlText(`${valid.firstName}'s WorkWrapped ${valid.periodLabel}`.trim());
  if (html.includes(TITLE_ELEMENT)) html = replaceLiteral(html, TITLE_ELEMENT, `<title>${title}</title>`);
  return html;
}

/** Read the embedded bundle back out of a document and validate it against the contract. */
export function readEmbeddedBundle(doc: Pick<Document, "getElementById">): ShareBundle | undefined {
  const text = doc.getElementById(BUNDLE_ELEMENT_ID)?.textContent?.trim();
  if (!text || text === BUNDLE_PLACEHOLDER) return undefined;
  try {
    const parsed = ShareBundle.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
