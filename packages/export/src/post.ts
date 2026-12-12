import type { ShareBundle, WrappedSlide } from "@workwrapped/schema";
import { scrubText } from "./bundle";

/**
 * Posting highlights to Teams, Viva Engage or LinkedIn.
 *
 * WorkWrapped never posts anything itself and asks for no permission to. It prepares a caption
 * and a picture from the scenes the person chose, then opens the app they picked, where they
 * choose the audience and press send themselves.
 */

export const SHARE_TARGETS = ["teams", "viva-engage", "linkedin"] as const;
export type ShareTarget = (typeof SHARE_TARGETS)[number];

export interface SharePost {
  caption: string;
  /** Where colleagues can make their own (this deployment's address). */
  appUrl: string;
}

/** Scenes that greet or wave goodbye; their headlines aren't highlights. */
const GREETING_SCENES = new Set<WrappedSlide["scene"]>([
  "intro",
  "summary",
  "looking-ahead",
  "share",
]);
const MAX_HIGHLIGHTS = 4;
/** Microsoft's limit for the Share to Teams message. */
const TEAMS_MESSAGE_LIMIT = 200;

/** "Your year, told in 5 projects" → "My year, told in 5 projects". A heuristic; the person can edit the caption. */
function firstPerson(headline: string): string {
  return headline
    .replace(/\bYour\b/g, "My")
    .replace(/\byour\b/g, "my")
    .replace(/\bYou\b(?=\s+[a-z])/g, "I")
    .replace(/\byou\b(?=\s+[a-z])/g, "I")
    .replace(/\byou\b/gi, "me");
}

function highlights(bundle: ShareBundle): string[] {
  return bundle.slides
    .filter((s) => !GREETING_SCENES.has(s.scene))
    .map((s) => firstPerson(scrubText(s.headline)))
    .filter(Boolean)
    .slice(0, MAX_HIGHLIGHTS);
}

/** A short, editable caption built only from the scenes in the bundle. */
export function buildShareCaption(bundle: ShareBundle): string {
  const lines = highlights(bundle).map((h) => `• ${h}`);
  const title = `My ${scrubText(bundle.periodLabel)} at work, wrapped`;
  return [
    lines.length ? `${title}:` : `${title}.`,
    ...lines,
    "",
    "Made with WorkWrapped.",
  ].join("\n");
}

/** Colleagues get a link to make their own; a public post never names the organisation's site. */
export function captionFor(target: ShareTarget, post: SharePost): string {
  return target === "linkedin"
    ? post.caption
    : `${post.caption}\n\nMake yours: ${post.appUrl}`;
}

/** The page each share button opens. */
export function shareTargetUrl(target: ShareTarget, post: SharePost): string {
  switch (target) {
    case "teams": {
      // Microsoft's Share to Teams dialog: the person picks a channel, a chat or a group chat there.
      const url = new URL("https://teams.microsoft.com/share");
      url.searchParams.set("href", post.appUrl);
      url.searchParams.set(
        "msgText",
        post.caption.replace(/\s*\n+\s*/g, " ").slice(0, TEAMS_MESSAGE_LIMIT),
      );
      return url.href;
    }
    case "linkedin": {
      const url = new URL("https://www.linkedin.com/feed/");
      url.searchParams.set("shareActive", "true");
      url.searchParams.set("text", post.caption);
      return url.href;
    }
    case "viva-engage":
      // Viva Engage has no documented link that pre-fills a post, so the caption travels by clipboard.
      return "https://engage.cloud.microsoft/";
  }
}

const XML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};
const escapeXml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => XML_ESCAPES[c]!);

function wrap(text: string, maxChars: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (line && `${line} ${word}`.length > maxChars) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = `${kept[maxLines - 1]!.replace(/[\s.,;:]+$/, "")}…`;
  return kept;
}

/**
 * A square picture (1080 × 1080) of the chosen highlights, as a self-contained SVG: system fonts,
 * no images, no links. The browser turns it into a PNG.
 */
export function renderShareCardSvg(bundle: ShareBundle): string {
  const name = scrubText(bundle.firstName);
  const period = scrubText(bundle.periodLabel);
  const items = highlights(bundle);
  const accents = ["#ffb020", "#7df2c5", "#cbb8ff", "#ff8fb1"];
  let y = 400;
  const rows = items
    .map((item, i) => {
      const lines = wrap(item, 34, 2);
      const top = y;
      y += lines.length * 58 + 44;
      const spans = lines
        .map(
          (l, n) =>
            `<tspan x="150" dy="${n === 0 ? 0 : 58}">${escapeXml(l)}</tspan>`,
        )
        .join("");
      return `<rect x="90" y="${top - 38}" width="14" height="${lines.length * 58 - 8}" rx="7" fill="${accents[i % accents.length]}"/><text x="150" y="${top}" font-size="46" font-weight="600" fill="#ffffff">${spans}</text>`;
    })
    .join("");
  const title = wrap(`${name}'s ${period}`, 18, 2)
    .map(
      (l, n) =>
        `<tspan x="90" dy="${n === 0 ? 0 : 100}">${escapeXml(l)}</tspan>`,
    )
    .join("");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1080" width="1080" height="1080" font-family="'Segoe UI', system-ui, -apple-system, Helvetica, Arial, sans-serif">`,
    `<rect width="1080" height="1080" fill="#2a27d6"/><rect width="1080" height="1080" fill="#1b1896" opacity="0.55"/>`,
    `<circle cx="960" cy="130" r="210" fill="#ffb020" opacity="0.9"/><circle cx="1010" cy="330" r="90" fill="#7df2c5" opacity="0.85"/>`,
    `<text x="90" y="120" font-size="34" font-weight="600" letter-spacing="4" fill="#cbb8ff">AT WORK, WRAPPED</text>`,
    `<text x="90" y="235" font-size="92" font-weight="800" fill="#ffffff">${title}</text>`,
    rows,
    `<text x="90" y="1010" font-size="34" font-weight="700" fill="#ffffff">WorkWrapped</text>`,
    `<text x="990" y="1010" font-size="26" text-anchor="end" fill="#cbb8ff">Counted from my own Microsoft 365</text>`,
    `</svg>`,
  ].join("");
}
