/**
 * Who is a real collaborator?
 *
 * One dependency-free participant classifier shared by acquisition (@workwrapped/graph stamps `Person.kind`)
 * and analysis (@workwrapped/analytics re-checks every participant), so datasets stored before a rule existed
 * still benefit. Deliberately conservative: a participant stays a "person" unless the address or display
 * name is clearly automated, a product, a brand, a list, a meeting bot or a test account. Whole domains
 * such as microsoft.com or github.com are never blocked (real people work there); rules match the shape
 * of the local part or the display name instead.
 */

export type ParticipantKind = "person" | "bot" | "service" | "group" | "organisation";

export interface ParticipantInput {
  name?: string | null;
  email?: string | null;
  /** Teams: posted by an application identity (bot, connector, workflow). */
  isApplication?: boolean;
}

export interface ParticipantClass {
  kind: ParticipantKind;
  /** Short reason code, for explainability and tests. */
  reason: string;
}

/** Kinds that can never be a collaborator. ("unknown" is not one of them: it just lacks evidence.) */
export function isNonPersonKind(kind: string | undefined): boolean {
  return kind === "bot" || kind === "service" || kind === "group" || kind === "organisation";
}

// ---------------------------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------------------------

const COMBINING = /[̀-ͯ]/g;
const fold = (s: string) => s.normalize("NFD").replace(COMBINING, "").toLowerCase();
/** "Fireflies.ai Notetaker" -> "fireflies ai notetaker" */
const phraseOf = (s: string) => fold(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** "O'Brien" -> "obrien", "obrienaoife9" -> "obrienaoife" */
const lettersOf = (s: string) => fold(s).replace(/[^a-z]+/g, "");
/** Words split on spaces and brackets, keeping in-word punctuation: "Sam Test-Smith" -> ["sam", "test-smith"]. */
const wordsOf = (s: string) =>
  fold(s)
    .split(/[\s,;:()[\]{}<>"|/\\]+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter(Boolean);

// Apostrophes are legal (and common: o'brien@) in the local part, not in the domain.
const ADDRESS = /^[^\s@<>"]+@[^\s@<>"']+\.[^\s@<>"']+$/;
const bareAddress = (s: string) => s.trim().replace(/^["'<(]*(?:mailto:)?|[>"')]+$/gi, "").trim();

/** True when a "display name" is really an email address or a guest UPN. */
export function isAddressLike(s: string | null | undefined): boolean {
  return !!s && ADDRESS.test(bareAddress(s));
}

const GUEST_UPN = /^(.+)_([^_@#\s]+\.[^_@#\s]+)#ext#@[^@\s]+$/i;

/** True for an Entra B2B guest UPN (`x_domain.tld#EXT#@tenant.onmicrosoft.com`). */
export function isGuestUpn(s: string | null | undefined): boolean {
  return !!s && /#ext#@/i.test(s);
}

/** `x_domain.tld#EXT#@tenant.onmicrosoft.com` -> `x@domain.tld` (case-insensitive `#EXT#`). Other input is returned trimmed. */
export function decodeGuestUpn(email: string): string {
  const s = email.trim();
  const m = GUEST_UPN.exec(s);
  return m ? `${m[1]}@${m[2]}` : s;
}

/** Lower-cased, guest-decoded address ("" when absent). */
export function normaliseAddress(email: string | null | undefined): string {
  return email ? decodeGuestUpn(bareAddress(email)).toLowerCase() : "";
}

/**
 * The label to show for a participant: their display name or, when that is missing or is just an
 * address / guest UPN, the decoded address. Never the raw `#EXT#` string.
 */
export function participantLabel(input: { name?: string | null; email?: string | null }): string | undefined {
  const name = (input.name ?? "").trim();
  if (name && !isAddressLike(name)) return name;
  if (name) return decodeGuestUpn(bareAddress(name));
  const email = (input.email ?? "").trim();
  return email ? decodeGuestUpn(email) : undefined;
}

/** "email.microsoft.com" -> "microsoft", "contoso.co.uk" -> "contoso", "loom.com" -> "loom". */
function registrableLabel(domain: string): string {
  const parts = domain.split(".").filter(Boolean);
  if (parts.length < 2) return parts[0] ?? "";
  const tld = parts[parts.length - 1]!;
  const sld = parts[parts.length - 2]!;
  if (parts.length >= 3 && tld.length === 2 && SECOND_LEVEL.has(sld)) return parts[parts.length - 3]!;
  return sld;
}
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "ac", "gov", "edu", "ltd", "plc", "nhs", "sch"]);

const domainIs = (domain: string, list: readonly string[]) => list.some((d) => domain === d || domain.endsWith(`.${d}`));

// ---------------------------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------------------------

/** Automated local parts: the token may appear anywhere, delimited by . _ + - ("learning-noreply", "flow-noreply"). */
const BOT_LOCAL_TOKEN =
  /(?:^|[._+-])(?:no[-_.]?reply|do[-_.]?not[-_.]?reply|donotreply|notifications?|notify|alerts?|newsletters?|news|mailer[-_.]?daemon|postmaster|bounces?|automated|automailer|daemon|digest|system|robot|bot)\d*(?:$|[._+-])/;
/** Automated local parts recognised by their start (Microsoft 365 / SaaS automation mailboxes). */
const BOT_LOCAL_START =
  /^(?:auto[-_.]?(?:reply|mail|mailer|notify|notifications?)|updates?|mailer|invites?|invitations?|reminders?|scheduler|calendar[-_.]?(?:notifications?|invites?|invitations?|reminders?)|workflows?|power[-_.]?automate|msonlineservices(?:team)?|maccount|microsoft365|o365mc|msgraph|msftsecurity|account[-_.]?security)\d*(?:[-_.+].*)?$/;
/** Sending subdomains that only carry automated mail (notifications.contoso.com). */
const BOT_SUBDOMAIN = /^(?:notifications?|notify|noreply|no-reply|mailer|bounces?|alerts?)\./;
/** Microsoft service mailboxes, only on Microsoft sending domains (people at microsoft.com are kept). */
const MS_DOMAIN = /(?:^|\.)(?:microsoft\.com|microsoftonline\.com|sharepointonline\.com|yammer\.com|teams\.mail\.microsoft|email\.teams\.microsoft\.com|planner\.office365\.com|office365\.com|microsoft365\.com)$/;
const MS_LOCAL = /^(?:no[-_.]?reply|notifications?|msonlineservicesteam|maccount|microsoft365|o365mc|planner|sharepoint|onedrive|teams|yammer|viva|msgraph|azure-noreply|forms|bookings|stream|powerbi|powerapps|flow|copilot|msft|msa)$/;

/** Meeting / AI notetaker and recorder bots, by display-name words. Wins over a human name inside it. */
const NOTETAKER_WORDS =
  /\b(?:note ?takers?|meeting (?:assistant|bot|recorder|notes)|recorder|recording bot|ai (?:assistant|notetaker|note taker|companion|scribe)|transcription|transcriber|transcript bot|scribe bot|otter ?pilot)\b/;
/** Notetaker vendors whose names are never a person's name (ambiguous ones like Gong, Grain, Jamie, Loom are matched by domain only). */
const NOTETAKER_VENDOR_NAME = /\b(?:fireflies(?: ai)?|otter ai|read ai|fathom|tldv|tl dv|meetgeek|avoma|sembly(?: ai)?|airgram|krisp(?: ai)?|bluedot|tactiq|notta|circleback|supernormal)\b/;
/** Domains that only send meeting-bot traffic: every address there is a bot. */
const NOTETAKER_DOMAINS = [
  "fireflies.ai",
  "otter.ai",
  "fathom.video",
  "read.ai",
  "tldv.io",
  "meetgeek.ai",
  "sembly.ai",
  "airgram.io",
  "krisp.ai",
  "bluedothq.com",
  "meetjamie.ai",
  "notta.ai",
  "tactiq.io",
  "circleback.ai",
  "supernormal.com",
];
/** Meeting-recording vendors whose staff also email customers: a bot unless the display name is clearly a human's. */
const RECORDER_VENDOR_DOMAINS = ["gong.io", "chorus.ai", "avoma.com", "grain.com", "grain.co", "loom.com", "fellow.app"];

/** Product / app sender names (folded). Matched as the whole name, optionally followed by generic sender words. */
const PRODUCTS = new Set(
  [
    "power automate",
    "microsoft flow",
    "power apps",
    "power bi",
    "power platform",
    "power pages",
    "power virtual agents",
    "copilot",
    "copilot studio",
    "m365 copilot",
    "dynamics 365",
    "teams",
    "forms",
    "planner",
    "bookings",
    "viva engage",
    "viva insights",
    "viva learning",
    "viva goals",
    "viva connections",
    "viva pulse",
    "viva glint",
    "viva topics",
    "yammer",
    "outlook",
    "office 365",
    "m365",
    "o365",
    "onedrive",
    "sharepoint",
    "sharepoint online",
    "workflows",
    "workflow",
    "azure",
    "azure devops",
    "azure ad",
    "azure active directory",
    "entra",
    "entra id",
    "intune",
    "exchange online",
    "onenote",
    "visual studio",
    "github",
    "gitlab",
    "bitbucket",
    "jira",
    "jira software",
    "jira service management",
    "jira service desk",
    "confluence",
    "trello",
    "slack",
    "zoom",
    "webex",
    "google calendar",
    "google meet",
    "google drive",
    "google docs",
    "google workspace",
    "linkedin",
    "linkedin learning",
    "calendly",
    "docusign",
    "adobe sign",
    "adobe acrobat sign",
    "dropbox",
    "servicenow",
    "workday",
    "zendesk",
    "hubspot",
    "smartsheet",
    "surveymonkey",
    "typeform",
    "mailchimp",
    "eventbrite",
    "sentry",
    "pagerduty",
    "datadog",
    "okta",
    "1password",
    "lastpass",
    "figma",
    "canva",
  ],
);
/** Company names: on their own they are an organisation, not a person. */
const COMPANIES = new Set(["microsoft", "google", "atlassian", "amazon", "amazon web services", "aws", "apple", "adobe", "salesforce", "openai", "oracle", "ibm", "cisco", "sap"]);
/** Words that may follow a product or brand without making the name a person's ("GitHub Notifications", "SharePoint Online"). */
const GENERIC_SENDER = new Set(
  `notifications notification alerts alert team online digest updates update support service services app apps bot mobile admin
security account accounts community news newsletter noreply no reply for business work calendar reminders reminder mail email
system via workflow workflows assistant hq inc ltd llc corp the ai cloud software platform portal center centre hub help desk
info official`.split(/\s+/),
);
/** Words that may surround a brand in an organisation sender ("The Loom Team", "Contoso Ltd"). */
const ORG_TRAILING = new Set(
  "inc ltd llc limited plc gmbh corp corporation company co hq team official app ai news updates newsletter support group".split(" "),
);
const TLD_TOKEN = /^[a-z0-9][a-z0-9-]*\.(?:ai|com|io|app|co|net|org|dev|so|ly|tv|video|cloud|tech|xyz|gg)$/;

/** Obvious test / placeholder accounts ("Test User", "demo.account@", "testuser1@"). Whole words only. */
const PLACEHOLDER = /^(?:test|demo|dummy|sample|sandbox)(?:user|users|account|acct|mailbox|admin|tenant|login)?\d*$/;
const PLACEHOLDER_BRACKETED = /[([]\s*(?:test|demo|dummy|sample|sandbox)(?:\s+(?:user|account|mailbox|only|tenant))?\s*[)\]]/i;
const GENERIC_ACCOUNT = new Set([
  "user", "users", "account", "accounts", "acct", "mailbox", "admin", "tenant", "login", "only", "mail", "email", "id", "contact", "service",
  "employee", "employees", "staff", "member", "guest", "manager", "approver", "requester", "customer", "client",
]);

/** Shared role mailboxes ("sales@", "hello@", "market@"): an organisation unless a person's name is on it. */
const ROLE_LOCAL =
  /^(?:sales|info|hello|hi|hey|contact|contactus|enquir(?:y|ies)|inquir(?:y|ies)|market|marketing|press|media|pr|careers|jobs|recruit(?:ment|ing)?|talent|billing|invoices?|accounts?|accounting|finance|payments?|orders?|reservations?|events?|reception|partners?|partnerships?|sponsors?|sponsorship|webmaster|feedback|customer[-_.]?(?:service|success|care)|customers?|care|help|team|office|studio|bookkeeping|hr|payroll|admissions)\d*$/;

/** Words that end an organisation's or department's name ("Adult Social Care", "Contoso Services"). */
const ORG_NAME_END = new Set(
  `care council services department dept office unit centre center committee board trust authority agency
ltd limited inc llc plc gmbh solutions systems consulting consultancy partners foundation association society
institute university college school academy hospital clinic ministry government desk helpdesk servicedesk
procurement recruitment admissions operations payroll finance accounts marketing sales`.split(/\s+/),
);

function isOrganisationName(phrase: string): boolean {
  const words = phrase.split(" ").filter(Boolean);
  return words.length >= 2 && ORG_NAME_END.has(words[words.length - 1]!);
}

const SERVICE_LOCAL =
  /^(?:svc|service|srv|system|sysadmin|admin|administrator|it[-_.]?support|helpdesk|servicedesk|support|jira|confluence|github|gitlab|azuredevops|devops|build|scanner|printer|calendar|booking|bookings|rooms?|meetingroom|facilities|hr[-_.]?system)\d*(?:[-_.].*)?$|^(?:sa|ci)(?:[-_].*|\d+)?$/;
const GROUP_LOCAL =
  /^(?:all|allstaff|all[-_.]staff|everyone|staff|team|teams|dl|list|group|grp|distro|announce|announcements|company|org|office)(?:[-_.].*)?$|[-_.](?:dl|list|all|team|group|grp|distro|guild|everyone)$|^(?:all|staff|dl)[-_.]|^everyone/;
const GROUP_NAME = /\b(?:all staff|everyone|distribution list|mailing list|dl)\b|^(?:all|team|group)\b/;

function productKind(phrase: string): ParticipantKind | undefined {
  if (!phrase) return undefined;
  if (phrase.startsWith("microsoft ")) return "bot"; // "Microsoft Power Automate", "Microsoft 365", "Microsoft account team"
  if (COMPANIES.has(phrase)) return "organisation";
  const words = phrase.split(" ");
  for (let i = words.length; i >= 1; i--) {
    const head = words.slice(0, i).join(" ");
    if (!PRODUCTS.has(head) && !COMPANIES.has(head)) continue;
    if (words.slice(i).every((w) => GENERIC_SENDER.has(w))) return PRODUCTS.has(head) ? "bot" : "organisation";
  }
  return undefined;
}

/** "Jane Doe via Jira", "Megan Bowen (via Google Docs)": a product sending on a person's behalf. */
function sentViaProduct(phrase: string): boolean {
  const m = /^.+? via (.+)$/.exec(phrase);
  return !!m && productKind(m[1]!) !== undefined;
}

/** "Loom" from loom.com, "Microsoft" from email.microsoft.com, "Fireflies.ai", "The Loom Team". */
function isBrandName(name: string, local: string, domain: string): boolean {
  const words = wordsOf(name);
  while (words.length > 1 && words[0] === "the") words.shift();
  while (words.length > 1 && ORG_TRAILING.has(words[words.length - 1]!.replace(/[^a-z0-9]/g, ""))) words.pop();
  if (words.length !== 1) return false;
  const token = words[0]!;
  if (TLD_TOKEN.test(token)) return true;
  if (!domain) return false;
  const compact = token.replace(/[^a-z0-9]/g, "");
  if (compact.length < 2 || compact !== registrableLabel(domain).replace(/[^a-z0-9]/g, "")) return false;
  // "Aoife <aoife@aoife.dev>" is a person on a vanity domain, not a brand.
  return lettersOf(local) !== lettersOf(token);
}

/** At least two real name words that aren't generic sender words or the sending brand: "Jane Doe" at gong.io. */
function looksLikeHumanName(name: string, domain: string): boolean {
  const label = domain ? registrableLabel(domain) : "";
  const words = wordsOf(name).filter((w) => !GENERIC_SENDER.has(w));
  return words.length >= 2 && words.every((w) => /^\p{L}[\p{L}'-]*$/u.test(w) && w !== label);
}

function isPlaceholder(words: readonly string[]): boolean {
  if (words.length === 0) return false;
  const ph = words.map((w) => PLACEHOLDER.test(w));
  // Given names never start with Test/Demo/Dummy/Sample/Sandbox ("Test User", "demo.account").
  if (ph[0]) return true;
  if (!ph.some(Boolean)) return false;
  // "User Test", "account-demo-01": nothing but placeholder and generic account words.
  if (words.every((w, i) => ph[i] || GENERIC_ACCOUNT.has(w) || /^\d+$/.test(w))) return true;
  // "Megan Bowen Test Account". A trailing surname alone ("Joe Sample", "Sam Test-Smith") stays a person.
  return words.some((_, i) => ph[i] && (GENERIC_ACCOUNT.has(words[i + 1] ?? "") || GENERIC_ACCOUNT.has(words[i - 1] ?? "")));
}

/**
 * Classifies a participant from its display name and address (and, for Teams, whether it posted as an
 * application). Returns "person" unless a rule clearly says otherwise.
 */
/**
 * True when the address's local part spells the display name ("pedro.sales" for "Pedro Sales"):
 * strong evidence of a person even when a surname is also a role or bot word (Sales, Care, Bot).
 * Lists and role mailboxes that spell themselves ("sales.team") are excluded.
 */
function addressSpellsName(name: string, local: string): boolean {
  const words = wordsOf(name).map(lettersOf).filter((w) => w.length >= 2);
  const tokens = local.split(/[._+-]+/).map(lettersOf).filter(Boolean);
  if (words.length < 2 || tokens.length < 2) return false;
  if (ROLE_LOCAL.test(tokens[0]!) || GROUP_LOCAL.test(local)) return false;
  return tokens.every((t) => t.length >= 2 && words.includes(t));
}

export function classifyParticipant(input: ParticipantInput): ParticipantClass {
  if (input.isApplication) return { kind: "bot", reason: "application-identity" };
  let email = normaliseAddress(input.email);
  let name = (input.name ?? "").trim();
  // A display name that is itself an address (or guest UPN) is not evidence of a person: classify the address.
  if (name && isAddressLike(name)) {
    if (!email) email = normaliseAddress(name);
    name = "";
  }
  const at = email.lastIndexOf("@");
  const local = at >= 0 ? email.slice(0, at) : "";
  const domain = at >= 0 ? email.slice(at + 1) : "";
  const phrase = phraseOf(name);
  const spelled = !!name && !!local && addressSpellsName(name, local);

  if (local) {
    if (!spelled && (BOT_LOCAL_TOKEN.test(local) || BOT_LOCAL_START.test(local))) return { kind: "bot", reason: "automated-address" };
    if (BOT_SUBDOMAIN.test(domain)) return { kind: "bot", reason: "automated-domain" };
    if (MS_DOMAIN.test(domain) && MS_LOCAL.test(local)) return { kind: "bot", reason: "microsoft-service-mailbox" };
  }
  if (phrase && NOTETAKER_WORDS.test(phrase)) return { kind: "bot", reason: "meeting-bot-name" };
  if (phrase && sentViaProduct(phrase)) return { kind: "bot", reason: "sent-via-product" };
  if (name && isBrandName(name, local, domain)) return { kind: "organisation", reason: "brand-name" };
  const product = productKind(phrase);
  if (product) return { kind: product, reason: product === "bot" ? "product-sender" : "company-name" };
  if (phrase && NOTETAKER_VENDOR_NAME.test(phrase)) return { kind: "bot", reason: "meeting-bot-vendor" };
  if (domain && domainIs(domain, NOTETAKER_DOMAINS)) return { kind: "bot", reason: "meeting-bot-domain" };
  if (domain && domainIs(domain, RECORDER_VENDOR_DOMAINS) && !looksLikeHumanName(name, domain)) return { kind: "bot", reason: "meeting-bot-domain" };
  if (name && (PLACEHOLDER_BRACKETED.test(name) || isPlaceholder(wordsOf(name)))) return { kind: "service", reason: "placeholder-account" };
  if (local && isPlaceholder(local.split(/[._+-]+/).filter(Boolean))) return { kind: "service", reason: "placeholder-account" };
  if (local && SERVICE_LOCAL.test(local)) return { kind: "service", reason: "service-mailbox" };
  if (local && GROUP_LOCAL.test(local)) return { kind: "group", reason: "list-address" };
  if (!email && phrase && GROUP_NAME.test(phrase)) return { kind: "group", reason: "list-name" };
  if (local && ROLE_LOCAL.test(local.replace(/\+.*$/, "")) && !looksLikeHumanName(name, domain)) return { kind: "organisation", reason: "role-mailbox" };
  if (phrase && !spelled && isOrganisationName(phrase)) return { kind: "organisation", reason: "organisation-name" };
  return { kind: "person", reason: "default" };
}

// ---------------------------------------------------------------------------------------------
// "Me" aliases
// ---------------------------------------------------------------------------------------------

export interface MeIdentity {
  id?: string;
  displayName?: string;
  firstName?: string;
  mail?: string;
  /** All of the user's own addresses (mail, UPN, otherMails, SMTP proxy addresses). */
  aliases?: readonly string[];
  /** The organisation's own domains. Another address there is a colleague, even one who shares your name. */
  homeDomains?: readonly string[];
}

export interface ParticipantIdentity {
  id?: string | null;
  email?: string | null;
  name?: string | null;
}

const SURNAME_PARTICLES = new Set(["o", "de", "da", "di", "du", "del", "della", "der", "den", "van", "von", "le", "la", "mac", "mc", "st", "ter", "ten", "bin", "al", "el", "ni", "nic", "ui", "mhic"]);

/** First-name and surname letter strings used to recognise your other accounts by their local part. */
function nameParts(user: MeIdentity): { first: string; surnames: string[] } {
  const display = fold(user.displayName ?? "").replace(/\([^)]*\)|\[[^\]]*\]/g, " ");
  let surnameWords: string[];
  let firstWords: string[];
  if (display.includes(",")) {
    // "O'Brien, Aoife"
    const [last = "", rest = ""] = display.split(",", 2);
    surnameWords = last.split(/\s+/).filter(Boolean);
    firstWords = rest.split(/\s+/).filter(Boolean);
  } else {
    const words = display.split(/\s+/).filter(Boolean);
    firstWords = words.slice(0, 1);
    let i = words.length - 1;
    while (i > 1 && SURNAME_PARTICLES.has(lettersOf(words[i - 1]!))) i--;
    surnameWords = words.length >= 2 ? words.slice(i) : [];
  }
  const first = lettersOf(user.firstName?.trim() || firstWords[0] || "");
  const candidates = new Set([lettersOf(surnameWords.join("")), lettersOf(surnameWords[surnameWords.length - 1] ?? "")]);
  const surnames = [...candidates].filter((s) => s.length >= 3 && s !== first);
  return { first: first.length >= 3 ? first : "", surnames };
}

/**
 * Builds a matcher that recognises the signed-in user's own identities: their id, mail and any alias
 * (guest UPNs decoded), a sender carrying their full display name (two or more words, accent- and
 * case-insensitive), and, when a participant has no real display name (missing, equal to the address,
 * or a guest UPN), an address whose local part contains both their first name and surname
 * ("obrienaoife9@example.org", "aoife.obrien@otherco.com" for Aoife O'Brien; not "aoife@otherco.ie").
 */
export function meAliasMatcher(user: MeIdentity): (p: ParticipantIdentity) => boolean {
  // "you+anything@domain" (plus addressing) is the same mailbox as "you@domain".
  const unplus = (a: string) => a.replace(/\+[^@]*@/, "@");
  const addresses = new Set<string>();
  for (const a of [user.mail, ...(user.aliases ?? [])]) {
    if (!a?.trim()) continue;
    addresses.add(a.trim().toLowerCase());
    addresses.add(normaliseAddress(a));
    addresses.add(unplus(normaliseAddress(a)));
  }
  const fullName = phraseOf(user.displayName ?? "");
  const meName = fullName.split(" ").length >= 2 ? fullName : "";
  const { first, surnames } = nameParts(user);
  const home = (user.homeDomains ?? []).map((d) => d.trim().toLowerCase()).filter(Boolean);
  // An address in your own organisation that isn't one of yours belongs to a colleague (a namesake
  // included): never "you" by name alone. Your other accounts live elsewhere (personal, guest, other tenants).
  const colleagueAddress = (addr: string) => {
    const domain = addr.split("@")[1] ?? "";
    return !!domain && home.some((d) => domain === d || domain.endsWith(`.${d}`));
  };

  return (p) => {
    if (p.id && user.id && p.id === user.id) return true;
    const raw = (p.email ?? "").trim().toLowerCase();
    const email = normaliseAddress(p.email);
    if (raw && (addresses.has(raw) || addresses.has(email) || addresses.has(unplus(email)))) return true;
    const name = (p.name ?? "").trim();
    const nameAddress = name && isAddressLike(name) ? normaliseAddress(name) : "";
    if (nameAddress && (addresses.has(nameAddress) || addresses.has(unplus(nameAddress)))) return true;
    const addr = email || nameAddress;
    const local = addr.split("@")[0] ?? "";
    const realName = !!name && !nameAddress && name.toLowerCase() !== local;
    if (addr && colleagueAddress(addr)) return false;
    if (realName) return !!meName && phraseOf(name) === meName;
    if (!addr || !first || surnames.length === 0) return false;
    const letters = lettersOf(local);
    return surnames.some((s) => letters.includes(s) && letters.replace(s, "").includes(first));
  };
}
