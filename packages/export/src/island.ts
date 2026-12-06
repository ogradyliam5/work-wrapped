/**
 * Data-island helpers with no runtime dependencies (safe for the tiny portable template).
 */
import type { ShareBundle } from "@workwrapped/schema";

/** Element id of the inert JSON data island in the portable template. */
export const BUNDLE_ELEMENT_ID = "ww-share-bundle";

/**
 * Read the embedded bundle from a document without schema validation (the bundle was
 * validated when the file was rendered). Returns undefined for an unfilled template.
 */
export function readEmbeddedBundleLoose(doc: Pick<Document, "getElementById">): ShareBundle | undefined {
  const text = doc.getElementById(BUNDLE_ELEMENT_ID)?.textContent?.trim();
  if (!text || !text.startsWith("{")) return undefined;
  try {
    const value = JSON.parse(text) as Partial<ShareBundle>;
    if (value && value.schemaVersion === "1.0.0" && Array.isArray(value.slides)) return value as ShareBundle;
  } catch {
    // fall through
  }
  return undefined;
}
