import type { Assertion } from "@workwrapped/schema";

/**
 * Sentence-level, window-based assertion detection.
 *
 * Each trigger is assessed inside its clause (clauses split on ; : dashes and ", so/but"), looking a
 * few words either side. Precedence: negated > proposed > tentative (strong) > planned > tentative
 * (weak) > completed > unknown. Only "completed" statements may later become confirmed/likely events.
 */

const NEGATION =
  /\b(?:not|never|no longer|won'?t|will not|didn'?t|did not|isn'?t|is not|wasn'?t|was not|hasn'?t|has not|haven'?t|have not|hadn'?t|had not|cannot|can'?t|couldn'?t|don'?t|do not|doesn'?t|does not|nothing)\b/;
const NEGATION_EVENT = /\b(?:postponed|delayed|cancell?ed|deferred|on hold|rolled back|slipped|pushed back|failed|called off|scrapped|abandoned)\b/;
const PROPOSAL =
  /\b(?:proposal|(?:i|we) propose|propose (?:we|that|to)|proposing|should we|shall we|could we|can we|what if|suggestion|(?:i|we) suggest|suggest (?:we|that)|how about|worth (?:discussing|considering|exploring)|thoughts on|rfc)\b/;
const TENTATIVE_STRONG = /\b(?:hopefully|hope (?:to|we|that|it)|maybe|might|perhaps|possibly|potentially|fingers crossed|if all goes well|with luck|tentative(?:ly)?|in theory)\b/;
const PLANNED =
  /\b(?:plan(?:s|ned|ning)? (?:to|for|on)|planned|will|shall|going to|gonna|next (?:week|month|year|quarter|monday|tuesday|wednesday|thursday|friday|saturday|sunday|sprint|release)|scheduled|upcoming|intend(?:s|ed)? to|aim(?:s|ing)? (?:to|for)|target(?:s|ing|ed)? (?:for|to)|on track (?:to|for)|due (?:on|by|to|in)|tomorrow|expect(?:s|ed)? (?:to|in|on|by)|expected|forecast|ready to|soon|later this|by (?:the )?end of|in (?:q[1-4]|h[12])|from (?:next|january|february|march|april|may|june|july|august|september|october|november|december))\b|'ll\b/;
const TENTATIVE_WEAK = /\b(?:if|unless|assuming|provided that|subject to|could|would)\b/;
const COMPLETED_CUE =
  /\b(?:is|are|was|were|has been|have been|had been|now|successfully|successful|today|this morning|this afternoon|yesterday|last (?:night|week)|tonight|went|done|achieved|delivered|completed|complete|recorded|confirmed|approved|finished|happened|took place|celebrat\w*|congratulations|congrats|well done|great work)\b|✅|🎉/;
const ANNOUNCEMENT =
  /\b(?:delighted|pleased|happy|proud|excited|thrilled) to (?:announce|share|confirm|welcome)\b|\bannounc(?:e|ed|es|ing)\b|\b(?:has been|was|is) (?:appointed|promoted)\b|\bcongratulations\b/;
const NOMINATION = /\b(?:nominated|nomination|nominee|shortlisted|short-listed|finalists?|in the running)\b/;
const MESSAGE_PROPOSAL = /^\s*(?:proposal|idea|suggestion|rfc|question)\s*[:-]/i;

const CLAUSE_SPLIT = /\s*(?:;|:(?!\d)|\s[–—-]\s|—|–|,\s*(?:so|but|however|although|though|yet)\b)\s*/g;

export interface AssessOptions {
  tense: "past" | "neutral";
  /** True when the whole message opens as a proposal ("Proposal: …"). */
  messageProposal?: boolean;
  /** True for artefacts (retrospectives, post-incident reviews) that imply completion. */
  artefactDone?: boolean;
  /** Announcement override applies (role/promotion types). */
  allowAnnouncement?: boolean;
  /** Award-like trigger: a nomination/shortlisting means the outcome is still pending ("unknown"). */
  awardLike?: boolean;
}

export function normaliseQuotes(s: string): string {
  return s.replace(/[’‘`´]/g, "'").replace(/[“”]/g, '"');
}

/** Words of `text` (lower case) – the last `n` or first `n`. */
function lastWords(text: string, n: number): string {
  const w = text.trim().split(/\s+/).filter(Boolean);
  return w.slice(Math.max(0, w.length - n)).join(" ");
}
function firstWords(text: string, n: number): string {
  return text.trim().split(/\s+/).filter(Boolean).slice(0, n).join(" ");
}

/** Clause [start, end) of a sentence that contains position `pos`. */
function clauseAround(sentence: string, pos: number): [number, number] {
  let start = 0;
  CLAUSE_SPLIT.lastIndex = 0;
  for (const m of sentence.matchAll(CLAUSE_SPLIT)) {
    const s = m.index!;
    const e = s + m[0].length;
    if (e <= pos) start = e;
    else if (s >= pos) return [start, s];
  }
  return [start, sentence.length];
}

/**
 * Assess the assertion of a trigger occupying [start, end) of `sentence`.
 * The sentence is the raw sentence; matching is done case-insensitively.
 */
export function assessAssertion(sentence: string, start: number, end: number, opts: AssessOptions): Assertion {
  const s = normaliseQuotes(sentence).toLowerCase();
  const [cs, ce] = clauseAround(s, start);
  const before = lastWords(s.slice(cs, start), 7);
  const after = firstWords(s.slice(end, ce), 6);
  const near = `${before} ${after}`;
  const isQuestion = /\?\s*$/.test(s.trim());

  if (NEGATION.test(before) || NEGATION.test(firstWords(s.slice(end, ce), 3)) || NEGATION_EVENT.test(near)) return "negated";
  if (opts.messageProposal || isQuestion || PROPOSAL.test(s)) return "proposed";
  if (opts.awardLike && NOMINATION.test(s)) return "unknown";
  if (TENTATIVE_STRONG.test(s)) return "tentative";
  if (PLANNED.test(near)) {
    if (opts.allowAnnouncement && ANNOUNCEMENT.test(s)) return "completed";
    return "planned";
  }
  if (TENTATIVE_WEAK.test(before)) return "tentative";
  if (opts.artefactDone) return "completed";
  if (opts.tense === "past") return "completed";
  if (COMPLETED_CUE.test(near)) return "completed";
  return "unknown";
}

export function isMessageProposal(text: string): boolean {
  return MESSAGE_PROPOSAL.test(text);
}

/** Precedence order used when combining several non-completed statements. */
export const NON_COMPLETED_PRECEDENCE: readonly Assertion[] = ["negated", "proposed", "tentative", "planned"];
