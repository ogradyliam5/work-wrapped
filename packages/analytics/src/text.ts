/** Text utilities: tokenisation, stop-words, subject normalisation, code extraction, sentences. */

const ENGLISH = `a an the and or but if then else of in on at to for from by with about as into onto over after before under
between out up down off is are was were be been being am do does did done have has had will would shall should can could
may might must this that these those it its i me my mine we us our ours you your yours he him his she her they them their
what which who whom whose when where why how all any both each few more most other some such no nor not only own same so
than too very just also there here again further once s t don now via per vs etc ie eg re fw fwd aw wg tr rv sv antw
let lets get got make made go going still yet even ever much many one two three four five six seven eight nine ten
please thanks thank hi hello hey dear regards cheers ok okay yes sure`;

/** Words that describe the shape of work rather than its subject. They never name a project or theme. */
const WORK_GENERIC = `new next last first final quick question questions query today tomorrow yesterday tonight week weeks weekly
month months monthly daily day days year years annual yearly quarter quarterly morning afternoon evening weekend
monday tuesday wednesday thursday friday saturday sunday mon tue wed thu fri sat sun jan feb mar apr jun jul aug sep sept oct nov dec
january february march april may june july august september october november december
meeting meetings call calls sync syncs catch catchup chat chats notes note update updates review reviews follow following followup
draft drafts agenda minutes discussion discuss session sessions check checkin checkins standup stand team teams group groups
project projects programme program initiative workstream work working item items action actions plan plans planning status
report reporting slides slide deck doc docs document documents file files shared invite invitation reminder fyi urgent important
info information request requests help need needs lunch learn learning coffee office cover ooo oof offsite logistics diagram wiki
expense expenses approval thought thoughts brown bag intro introduction all hands allhands townhall town hall kick kickoff
prep stakeholder stakeholders vs time timing copy version latest new old misc general various thing things stuff
attached attachment link links see look looking want wanted like idea ideas regarding re about cc bcc
documents xlsx docx pptx vsdx pdf csv txt msg one results result outcome tracker trackers checklist checklists runbook runbooks matrix log logs playbook template templates catalogue catalog register`;

export const STOP_WORDS: ReadonlySet<string> = new Set(`${ENGLISH} ${WORK_GENERIC}`.split(/\s+/).filter(Boolean));

/**
 * Acronyms that describe a document type, role, process or technology rather than a specific project.
 * They are never treated as project codes.
 */
export const GENERIC_ACRONYMS: ReadonlySet<string> = new Set(
  `ADR RFC RFP RFI RFQ ITT SOW PO API APIS UAT QA PR PRS CI CD POC MVP KPI KPIS OKR OKRS SLA SLAS SLO SLOS ARB HR IT AI ML BI UX UI
FAQ ETA EOD EOW COB FYI ASAP TBD TBC AOB NB CEO CTO CIO CFO COO CISO VP SVP EVP MD PM PMO EM GM Q1 Q2 Q3 Q4 H1 H2 FY YTD MTD SEV
INC CHG REQ RITM KB ISO GDPR SSO MFA VPN AWS GCP SQL CSV PDF PPT PPTX XLS XLSX DOC DOCX URL URI IP DNS ID IDS OOO OOF WFH BAU RAID
RACI ROI TCO NPS CSAT EMEA APAC LATAM UK US USA EU IE NA DR BCP MI MS M365 O365 ADO CR PDP ARR MRR B2B B2C SAAS PAAS IAAS IAM
SOC CAB NDA MSA ETL ELT DB VM VMS AKS K8S EKS GKE NOTE TODO FW RE FWD URGENT ACTION INFO UPDATE REMINDER EXTERNAL IMPORTANT
THE AND FOR NEW NOW ALL OUT RSVP TEAM TEAMS IOT SDK CLI GUI OS HTTP HTTPS JSON XML YAML REST SOAP SSL TLS PKI CRM ERP HRIS LMS
CMS DMS WIP RCA PIR SME SMES TOR TORS LOE RAG BRB TL DR MOM DOD DOR NFR NFRS SPOF PII PCI SOX HIPAA AML KYC EOY EOM`.split(/\s+/),
);

const COMBINING = /[̀-ͯ]/g;

export function foldDiacritics(s: string): string {
  return s.normalize("NFD").replace(COMBINING, "");
}

/** Lower-case word tokens (letters/digits), diacritics folded, numbers and very short tokens removed. */
export function rawTokens(text: string): string[] {
  const out: string[] = [];
  for (const m of foldDiacritics(text).toLowerCase().matchAll(/[a-z0-9]+/g)) {
    let t = m[0];
    if (/^\d+$/.test(t)) continue;
    if (/^v\d+$/.test(t)) continue;
    if (/^[a-z]{1,2}\d+$/.test(t)) continue; // q3, h1, fy26, p1
    if (/^[a-z]{3,}\d+$/.test(t)) t = t.replace(/\d+$/, ""); // sev1 -> sev, wave14 -> wave
    if (t.length < 2) continue;
    out.push(t);
  }
  return out;
}

/** Content tokens: raw tokens minus stop-words and any extra exclusions (person names, own organisation). */
export function contentTokens(text: string, exclude?: ReadonlySet<string>): string[] {
  return rawTokens(text).filter((t) => !STOP_WORDS.has(t) && !(exclude?.has(t) ?? false));
}

const REPLY_PREFIX = /^\s*(?:(?:re|fw|fwd|aw|wg|tr|rv|sv|antw|vs|r)\s*(?:\[\d+\])?\s*:\s*)+/i;

/** Strip reply/forward prefixes (repeatedly). */
export function stripReplyPrefix(subject: string): string {
  return subject.replace(REPLY_PREFIX, "").trim();
}

export function isReplySubject(subject: string): boolean {
  return REPLY_PREFIX.test(subject);
}

/** Display-safe cleaned subject: no RE/FW prefixes, no [tags], collapsed whitespace. */
export function cleanSubject(subject: string): string {
  return stripReplyPrefix(subject)
    .replace(/\[[^\]]*\]\s*/g, "")
    .replace(/\((?:external|ext|internal)\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Normalised subject key: no RE/FW, no [tags], no ticket refs, no numbers, no punctuation, lower case. */
export function normaliseSubject(subject: string): string {
  return foldDiacritics(cleanSubject(subject))
    .replace(/\b[A-Z][A-Z0-9]{1,9}-\d+\b/g, " ")
    .replace(/\d+/g, " ")
    .replace(/[^A-Za-z\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export interface ExtractedCodes {
  /** Upper-case project codes (from [TAGS] and ALL-CAPS words). */
  codes: string[];
  /** Prefixes of ticket references (ATL-123 -> ATL). */
  tickets: string[];
  /** Explicit names such as "Project Atlas" or "Atlas Programme". */
  explicitNames: Array<{ name: string; key: string }>;
}

const EXPLICIT_PREFIX = /\b(?:Project|Programme|Program|Initiative|Operation)\s+([A-Z][\p{L}'’-]+)/gu;
const EXPLICIT_SUFFIX = /\b([A-Z][\p{L}'’-]+)\s+(?:Programme|Program|Project)\b/gu;

function isGenericCode(code: string): boolean {
  return GENERIC_ACRONYMS.has(code) || STOP_WORDS.has(code.toLowerCase());
}

/** Extract project codes, ticket prefixes and explicit project names from a title-like string. */
export function extractCodes(text: string): ExtractedCodes {
  const codes = new Set<string>();
  const tickets = new Set<string>();
  const explicit = new Map<string, string>();
  const folded = foldDiacritics(text);
  for (const m of folded.matchAll(/\[([A-Za-z][A-Za-z0-9_-]{1,11})\]/g)) {
    const c = m[1]!.toUpperCase();
    if (!isGenericCode(c)) codes.add(c);
  }
  const withoutTickets = folded.replace(/\b([A-Z][A-Z0-9]{1,9})-(\d{1,6})\b/g, (_all, prefix: string) => {
    if (!isGenericCode(prefix)) tickets.add(prefix);
    return " ";
  });
  for (const m of withoutTickets.matchAll(/\b([A-Z][A-Z0-9]{2,9})\b/g)) {
    const c = m[1]!;
    if ((c.match(/[A-Z]/g) ?? []).length < 2) continue;
    if (!isGenericCode(c)) codes.add(c);
  }
  for (const re of [EXPLICIT_PREFIX, EXPLICIT_SUFFIX]) {
    for (const m of text.matchAll(re)) {
      const word = m[1]!;
      const key = foldDiacritics(word).toLowerCase().replace(/[^a-z0-9]/g, "");
      if (key.length < 3 || STOP_WORDS.has(key)) continue;
      if (!explicit.has(key)) explicit.set(key, re === EXPLICIT_PREFIX ? m[0] : `Project ${word}`);
    }
  }
  return {
    codes: [...codes],
    tickets: [...tickets],
    explicitNames: [...explicit.entries()].map(([key, name]) => ({ key, name })),
  };
}

/** Split text into sentences (keeps the punctuation). */
export function splitSentences(text: string): string[] {
  return text
    .replace(/\r/g, "")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Title-case while preserving acronyms and short connector words. */
export function titleCase(s: string): string {
  const small = new Set(["and", "or", "of", "for", "the", "a", "an", "to", "in", "on", "x", "&"]);
  return s
    .split(/\s+/)
    .filter(Boolean)
    .map((w, i) => {
      if (/^[A-Z0-9]{2,}$/.test(w)) return w;
      if (i > 0 && small.has(w.toLowerCase())) return w.toLowerCase();
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(" ");
}

/** Truncate to max chars on a word boundary, adding an ellipsis. */
export function truncate(s: string, max: number): string {
  const clean = s.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).trimEnd()}…`;
}

export function jaccard<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const x of small) if (large.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
