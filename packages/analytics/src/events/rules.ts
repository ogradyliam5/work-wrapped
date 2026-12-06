import type { EventType } from "@workwrapped/schema";

/**
 * Trigger rules. `tense: "past"` triggers assert completion by themselves (unless a cue says otherwise);
 * `"neutral"` triggers (nouns, base verbs) need a completion cue in their clause to be "completed".
 */
export interface TypeRule {
  type: EventType;
  re: RegExp;
  weight: number;
  tense: "past" | "neutral";
  /** Only applies to subject lines / titles. */
  subjectOnly?: boolean;
}

const r = (type: EventType, re: RegExp, weight: number, tense: "past" | "neutral" = "past", subjectOnly = false): TypeRule => ({
  type,
  re: new RegExp(re.source, "gi"),
  weight,
  tense,
  subjectOnly,
});

export const RULES: readonly TypeRule[] = [
  // Go-live / deployment / launch
  r("go-live", /\bwent live\b|\bgone live\b/, 3),
  r("go-live", /\b(?:is|are|now) (?:now )?live\b/, 3),
  r("go-live", /\blive in production\b/, 2.5, "neutral"),
  r("go-live", /\bgo(?:es|ing)?[- ]live\b/, 3, "neutral"),
  r("deployment", /\bdeployed\b|\brolled out\b|\breleased to production\b/, 2),
  r("deployment", /\bdeployment\b|\brollout\b|\brelease\b/, 1, "neutral"),
  r("launch", /\blaunched\b/, 2.5),
  r("launch", /\blaunch(?:es|ing)?\b/, 2, "neutral"),
  // Completion & delivery
  r("completion", /\b(?:is|are|was|were|now|has been|have been) (?:now )?(?:fully )?(?:complete|completed|finished|done)\b/, 2.5),
  r("completion", /\b(?:migration|project|programme|program|phase|rollout|work|wave|upgrade|implementation) (?:is )?complete\b/, 2.5),
  r("completion", /\bcompleted\b|\bdecommissioned\b|\bwrapped up\b|\bfinished\b/, 2),
  r("completion", /\b(?:have been|were|fully|successfully) migrated\b/, 1.5),
  r("delivery-milestone", /\bmilestone\b/, 1.5, "neutral"),
  r("delivery-milestone", /\bdelivered\b|\bshipped\b|\bhanded over\b/, 2),
  // Decisions & approvals
  r("decision", /\bdecided\b|\bagreed to\b/, 2.5),
  r("decision", /\bdecision\b/, 2, "neutral"),
  r("decision", /\badr-?\s?\d+\b|\barchitecture decision record\b/, 1.5, "neutral"),
  r("approval", /\bapproved\b|\bapproval (?:granted|received)\b|\bgreen[- ]?lit\b|\bgot the go[- ]ahead\b/, 1.5),
  r("sign-off", /\bsigned[- ]off\b/, 2.5),
  r("sign-off", /\bsign[- ]?off\b/, 2, "neutral"),
  // Contracts
  r("contract-award", /\bcontract (?:has been |was |is |been )?awarded\b|\bawarded (?:us |the |a )?(?:the )?contract\b/, 4),
  r("contract-award", /\b(?:won|secured|signed) (?:the|a|our|this) (?:contract|deal|tender|bid)\b/, 3.5),
  r("contract-award", /\bcontract award\b/, 3, "neutral"),
  r("contract-award", /\b(?:contract|renewal|agreement)\b[^.;]{0,20}?\b(?:signed|renewed)\b|\brenewal (?:agreed|confirmed)\b/, 3),
  // Issues
  r("issue-resolution", /\bresolved\b|\brestored\b|\bmitigated\b|\bfixed\b/, 2),
  r("issue-resolution", /\broot cause\b/, 1.5, "neutral"),
  r("issue-resolution", /\bincident\b|\boutage\b|\bsev(?:erity)?\s?[12]\b|\bp[12] incident\b/, 1, "neutral"),
  r("issue-resolution", /\bpost[- ]incident review\b|\bpost[- ]mortem\b/, 2, "neutral"),
  // Customer & outcomes
  r("customer-feedback", /\bcustomer feedback\b|\bclient feedback\b|\bfeedback from (?:the |our )?(?:customer|client)s?\b/, 3, "neutral"),
  r("customer-feedback", /\b(?:customer|client)s? (?:love[sd]?|praised|said)\b/, 2),
  r("quantified-improvement", /\b(?:reduc|improv|increas|cut|drop|decreas|fell|lower|shorten|boost|grew|rais|halv|doubl|speed)\w*[^.;%]{0,50}?\d+(?:\.\d+)?\s?%/, 3),
  r("quantified-improvement", /\b\d+(?:\.\d+)?\s?%\s+(?:faster|reduction|improvement|increase|decrease|fewer|less|more|lower|higher|uplift)\b/, 3),
  r("quantified-improvement", /\b(?:cut|reduc\w*|lower\w*|improv\w*|increas\w*|boost\w*|grew|rais\w*|dropp?\w*)\b[^.;]{0,40}?\bby (?:about |around |roughly |nearly |almost |over |more than )?(?:a third|a quarter|half|two thirds|three quarters|a fifth)\b/, 3),
  r("quantified-improvement", /\bhours? saved\b|\bsav(?:ed|es|ing) (?:about |around |over )?\d+(?:\.\d+)? (?:hours?|days?|minutes?)\b/, 2.5),
  r("savings", /\bsav(?:ed|es|ing|ings)\b[^.;]{0,25}?[€$£]\s?\d/, 3),
  r("savings", /[€$£]\s?\d[\d,.]*\s?(?:k|m|bn|million|thousand)?\s+(?:in |of )?(?:annual |yearly |recurring )?(?:cost )?savings?\b/, 3),
  r("savings", /\bcost (?:reduction|avoidance)\b/, 2, "neutral"),
  r("revenue", /\brevenue\b|\bbookings\b/, 2, "neutral"),
  r("business-outcome", /\b(?:signed|onboarded|won|acquired) \d+ (?:new )?(?:customers|clients|accounts)\b/, 3),
  r("business-outcome", /\b(?:increased|grew|boosted) (?:sales|adoption|usage|conversion|engagement)\b/, 2),
  // Recognition
  r("recognition", /\bcongratulations\b|\bcongrats\b|\bkudos\b|\bshout[- ]?out\b/, 2),
  r("recognition", /\baward(?:ed)?\b|\bwon\b/, 2),
  r("recognition", /\b(?:great|fantastic|amazing|excellent|outstanding|brilliant|superb|incredible) (?:work|job|effort|catch|result|leadership)\b|\bwell done\b/, 1.5),
  r("recognition", /\brecogni[sz](?:ed|ing|ition)\b/, 1.5),
  r("recognition", /\bthank you\b/, 1),
  r("recognition", /\bthanks\b/, 0.5),
  // "Thank you – <topic>" / "Thank you for <topic>" subjects (a bare "Thanks!" is not recognition).
  r("recognition", /^\s*(?:a (?:big |huge )?)?thank you\s*(?:[-–—:]|for\b)\s*\w+/, 2, "past", true),
  // Role & growth
  r("promotion", /\bpromoted\b/, 4),
  r("promotion", /\bpromotion\b/, 3, "neutral"),
  r("new-responsibility", /\b(?:has been |was |is |been )?appointed\b/, 3),
  r("new-responsibility", /\bwill (?:lead|head|own|run|chair)\b|\btak(?:e|es|ing|en) over (?:responsibility|ownership|as)\b|\bnew role\b|\bleadership of\b/, 2.5, "neutral"),
  r("new-responsibility", /\b(?:delighted|pleased|happy|proud|excited|thrilled) to announce\b/, 1.5),
  r("new-responsibility", /\bleadership\b/, 0.5, "neutral", true),
  r("certification", /\bpassed (?:the|my|your|an?)\b[^.]{0,60}?\bexam\b|\bexam passed\b/, 3.5),
  r("certification", /\bearned\b[^.]{0,60}?\b(?:certification|badge|credential)\b/, 3),
  r("certification", /\bcertified\b/, 2.5),
  r("certification", /\bcertification\b/, 2, "neutral"),
  r("training", /\bcompleted (?:the |a |an |your |my )?(?:course|training|module|learning path|programme|program|workshop|bootcamp)\b/, 4),
  r("training", /\b(?:course|training|module|learning path|bootcamp) (?:completed|complete|finished)\b/, 4),
  r("training", /\bcertificate of completion\b|\bgraduated\b/, 2.5),
];

/** Fast pre-filter: a record with none of these stems cannot match any rule. */
export const TRIGGER_PREFILTER =
  /live|deploy|rollout|release|launch|complet|decommission|wrapped|finish|migrat|milestone|deliver|shipped|handed|decid|agreed|decision|adr|approv|green|go-ahead|sign|contract|award|won|secured|resolv|restor|mitigat|fixed|root cause|incident|outage|sev|mortem|feedback|customer|client|%|hours? saved|sav|cost|revenue|booking|congrat|kudos|shout|great|fantastic|amazing|excellent|outstanding|brilliant|superb|incredible|well done|recogni|thank|promot|appoint|will |tak|new role|leadership|announce|passed|earned|certif|course|training|module|learning path|bootcamp|graduat|a third|a quarter|two thirds|three quarters|a fifth|by half|nominat|shortlist|finalist|renew/i;

export type EventFamily = "release" | "completion" | "decision" | "award" | "resolution" | "outcome" | "recognition" | "growth" | "role" | "other";

export const FAMILY: Record<EventType, EventFamily> = {
  "go-live": "release",
  deployment: "release",
  launch: "release",
  completion: "completion",
  "delivery-milestone": "completion",
  decision: "decision",
  approval: "decision",
  "sign-off": "decision",
  "contract-award": "award",
  "issue-resolution": "resolution",
  "customer-feedback": "outcome",
  "quantified-improvement": "outcome",
  "business-outcome": "outcome",
  savings: "outcome",
  revenue: "outcome",
  recognition: "recognition",
  certification: "growth",
  training: "growth",
  promotion: "role",
  "new-responsibility": "role",
  other: "other",
};

/** Milestone strength of each type in [0,1] (the "milestone signals" ranking component). */
export const MILESTONE_WEIGHT: Record<EventType, number> = {
  "go-live": 1,
  launch: 0.95,
  "contract-award": 0.95,
  completion: 0.9,
  promotion: 0.9,
  "issue-resolution": 0.85,
  "quantified-improvement": 0.85,
  savings: 0.85,
  revenue: 0.85,
  "new-responsibility": 0.85,
  deployment: 0.8,
  "delivery-milestone": 0.8,
  "business-outcome": 0.8,
  recognition: 0.8,
  decision: 0.75,
  "customer-feedback": 0.75,
  certification: 0.75,
  approval: 0.6,
  "sign-off": 0.6,
  training: 0.5,
  other: 0.3,
};

/** Tie-break priority when two types score the same (earlier wins). */
export const TYPE_PRIORITY: readonly EventType[] = [
  "contract-award",
  "go-live",
  "launch",
  "certification",
  "training",
  "promotion",
  "new-responsibility",
  "issue-resolution",
  "completion",
  "quantified-improvement",
  "savings",
  "revenue",
  "business-outcome",
  "customer-feedback",
  "decision",
  "deployment",
  "delivery-milestone",
  "sign-off",
  "approval",
  "recognition",
  "other",
];

export const TYPE_LABEL: Record<EventType, string> = {
  "go-live": "Go-live",
  deployment: "Deployment",
  launch: "Launch",
  completion: "Completion",
  approval: "Approval",
  "sign-off": "Sign-off",
  "contract-award": "Contract award",
  "delivery-milestone": "Delivery milestone",
  "issue-resolution": "Issue resolved",
  "customer-feedback": "Customer feedback",
  recognition: "Recognition",
  promotion: "Promotion",
  certification: "Certification",
  training: "Training completed",
  decision: "Decision",
  "business-outcome": "Business outcome",
  "quantified-improvement": "Measured improvement",
  savings: "Savings",
  revenue: "Revenue",
  "new-responsibility": "New responsibility",
  other: "Milestone",
};

/** Types that automated senders (certification bodies, learning platforms) may legitimately produce. */
export const AUTOMATED_ALLOWED: ReadonlySet<EventType> = new Set<EventType>(["certification", "training"]);

/** Title patterns of artefacts (files, meetings) that imply the event already happened. */
export const ARTEFACT_DONE = /\b(?:retrospective|retro|post[- ]incident|post[- ]mortem|lessons[- ]learn(?:ed|t)|close[- ]?out|closure report|celebration|wrap[- ]?up)\b/i;
