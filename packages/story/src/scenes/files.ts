import { FILE_FAMILIES, FILE_LOCATION_LABELS, FileFamily, FileLocation, MONTH_NAMES, monthLabel } from "@workwrapped/schema";
import type { MetricView, PlanContext } from "../context";
import { chooseKicker, chooseLine, footnote, pickIndex, provenanceOf, SCALE_NOT_SCORE } from "../copy";
import { capitalise, clampText, firstSentence, formatNumber, HEADLINE_MAX } from "../format";
import type { DraftOf } from "../types";
import type { SceneEnv } from "./env";

/** Fewer files than this and the scene is left out (the count still shows in year-in-motion). */
export const FILES_MIN_TOUCHED = 5;
export const FILES_LOWER_BOUND_NOTE = "Figures with a + are lower bounds";
export const FILES_SEARCH_NOTE = "Files are found through Microsoft Search, which can miss a few, so the real number may be slightly higher";
export const FILE_NAMES_NOTE = "File names are never shown";
export const AI_USAGE_NOTE = "Copilot and Cowork figures show how you used those tools, not how productive you were";

const MONTH_KEY = /^\d{4}-\d{2}$/;
type Data = DraftOf<"files">["data"];
type Bound = Data["bound"];

/** "455+" for a lower bound, "~455" for an estimate, else "455" (the summary card's style). */
function marked(n: number, bound: Bound, locale: string): string {
  const v = formatNumber(n, locale);
  return bound === "lower-bound" ? `${v}+` : bound === "estimate" ? `~${v}` : v;
}

const count = (n: number | undefined) => (Number.isFinite(n) ? Math.max(0, Math.round(n!)) : 0);

/** Breakdown keys may be family ids ("word") or labels ("Word", "Images"). */
function asFamily(key: string): FileFamily | undefined {
  const k = key.trim().toLowerCase();
  return FileFamily.options.find((f) => f === k || FILE_FAMILIES[f].label.toLowerCase() === k);
}

function asLocation(key: string): FileLocation | undefined {
  const k = key.trim().toLowerCase();
  return FileLocation.options.find((l) => l === k || FILE_LOCATION_LABELS[l].toLowerCase() === k);
}

/** Sorted, non-zero entries of a categorical breakdown, keyed by a known category. */
function ranked<K extends string>(view: MetricView | undefined, parse: (key: string) => K | undefined, order: readonly K[]) {
  const totals = new Map<K, number>();
  for (const [key, v] of Object.entries(view?.metric.breakdown ?? {})) {
    const k = parse(key);
    if (k) totals.set(k, (totals.get(k) ?? 0) + count(v));
  }
  return [...totals]
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0]))
    .map(([key, value]) => ({ key, value }));
}

/** A site name is never shown when it matches something the user hid or excluded. */
function isPrivateName(ctx: PlanContext, name: string): boolean {
  const n = name.trim().toLowerCase();
  if (!n || ctx.hasExcludedKeyword(name)) return true;
  if (ctx.prefs.excludedPeople.some((p) => p.length > 2 && n.includes(p))) return true;
  return ctx.report.projects.some((p) => ctx.isHiddenProject(p.id) && p.name.trim().toLowerCase() === n);
}

export function filesScene({ ctx }: SceneEnv): DraftOf<"files"> | undefined {
  if (ctx.sourceState("files") === "off") return undefined;
  const touched = ctx.metric("filesTouched");
  if (!touched || touched.value < FILES_MIN_TOUCHED) return undefined;

  const total = count(touched.value);
  const bound: Bound = touched.lowerBound ? "lower-bound" : touched.estimate ? "estimate" : "exact";
  const N = marked(total, bound, ctx.locale);
  const used: MetricView[] = [touched];
  const use = (v: MetricView | undefined) => {
    if (v && !used.includes(v)) used.push(v);
  };

  // ---- Breakdowns ----
  const typeView = ctx.metric("filesByType");
  const families = ranked(typeView, asFamily, FileFamily.options).map(({ key, value }) => ({ family: key, label: FILE_FAMILIES[key].label, value }));
  const locView = ctx.metric("filesByLocation");
  const locations = ranked(locView, asLocation, FileLocation.options).map(({ key, value }) => ({ location: key, label: FILE_LOCATION_LABELS[key], value }));
  const familyTotal = families.reduce((a, f) => a + f.value, 0);
  const locationTotal = locations.reduce((a, l) => a + l.value, 0);

  const monthly = Object.entries(touched.metric.breakdown ?? {}).filter(([k]) => MONTH_KEY.test(k) && ctx.periodMonths.includes(k));
  const months = ctx.periodMonths.map((m) => ({ month: m, value: count(monthly.find(([k]) => k === m)?.[1]) }));
  const peak = months.filter((m) => m.value > 0).length >= 3 ? months.reduce((best, m) => (m.value > best.value ? m : best), months[0]!) : undefined;
  const peakMonth = peak ? { month: peak.month, label: MONTH_NAMES[Number(peak.month.slice(5, 7)) - 1] ?? monthLabel(peak.month, true), value: peak.value } : undefined;

  // ---- Facts (never file names) ----
  /** A short line, the metrics behind it, and how any number in it is qualified. */
  type Fact = { text: string; views: MetricView[]; bounds: Bound[] };
  const boundOf = (v: MetricView | undefined): Bound => (v?.lowerBound ? "lower-bound" : v?.estimate ? "estimate" : "exact");
  const fact = (slot: string, variants: Array<() => string | undefined>, views: Array<MetricView | undefined> = [], bounds: Bound[] = []): Fact | undefined => {
    const text = chooseLine(ctx.seed, `files:${slot}`, variants, null, HEADLINE_MAX);
    return text ? { text, views: views.filter((v): v is MetricView => !!v), bounds } : undefined;
  };

  const top = families[0];
  const second = families[1];
  const topShare = top && familyTotal > 0 ? top.value / familyTotal : 0;
  let typeFact: Fact | undefined;
  if (top && top.family !== "other" && topShare >= 0.5) {
    const noun = FILE_FAMILIES[top.family].noun;
    typeFact = fact("type", [() => `Mostly ${noun}`, () => `${capitalise(noun)} led the way`, () => `Your go-to: ${noun}`], [typeView]);
  } else if (top && top.family !== "other" && topShare >= 0.25 && second && second.family !== "other") {
    const a = FILE_FAMILIES[top.family].noun;
    const b = FILE_FAMILIES[second.family].noun;
    typeFact = fact("type", [() => `${capitalise(a)} first, then ${b}`, () => `Mostly ${a} and ${b}`], [typeView]);
  }

  const home = locations[0];
  const homeShare = home && locationTotal > 0 ? home.value / locationTotal : 0;
  let locationFact: Fact | undefined;
  if (home && home.location !== "unknown") {
    const where = home.label;
    if (homeShare >= 0.999) locationFact = fact("where", [() => `All of them lived in ${where}`, () => `Every one of them lived in ${where}`], [locView]);
    else if (homeShare >= 0.5) locationFact = fact("where", [() => `Most of them lived in ${where}`, () => `${where} was home for most of them`], [locView]);
    else if (homeShare >= 0.3) locationFact = fact("where", [() => `${where} was their most common home`, () => `More lived in ${where} than anywhere else`], [locView]);
  }

  const monthFact = peakMonth
    ? fact("month", [() => `Your busiest file month was ${peakMonth.label}`, () => `${peakMonth.label} was your busiest file month`, () => `Files peaked in ${peakMonth.label}`])
    : undefined;

  // The busiest site, only when it clearly leads and nothing hidden would be revealed.
  const siteView = ctx.metric("filesTopSites");
  const sites = Object.entries(siteView?.metric.breakdown ?? {})
    .map(([name, v]) => ({ name: name.trim(), value: count(v) }))
    .filter((x) => x.name && x.value > 0)
    .sort((a, b) => b.value - a.value || (a.name < b.name ? -1 : 1));
  const topSite = sites[0];
  const siteFact =
    topSite && topSite.value >= 2 && (sites[1]?.value ?? 0) < topSite.value && !isPrivateName(ctx, topSite.name)
      ? fact("site", [() => `Busiest site: ${clampText(topSite.name, 40)}`, () => `${clampText(topSite.name, 34)} was your busiest site`], [siteView])
      : undefined;

  const createdView = ctx.metric("filesCreated");
  const created = createdView ? count(createdView.value) : 0;
  const createdN = marked(created, boundOf(createdView), ctx.locale);
  const createdFact =
    createdView && created > 0 && created <= total
      ? fact("created", [() => `${createdN} of them were brand new`, () => `You started ${createdN} of them from scratch`], [createdView], [boundOf(createdView)])
      : undefined;

  // Files made with Microsoft 365 Copilot Chat or Cowork, and Cowork tasks: how the tools were used, never productivity.
  const aiView = ctx.metric("filesMadeWithAi");
  const tasksView = ctx.metric("coworkTasks");
  const aiTotal = aiView ? count(aiView.value) : 0;
  const aiSplit = aiView?.metric.breakdown;
  const copilotFiles = count(aiSplit?.["copilot-chat"]);
  const coworkFiles = count(aiSplit?.cowork);
  const taskCount = tasksView ? count(tasksView.value) : 0;
  const cop = marked(copilotFiles, boundOf(aiView), ctx.locale);
  const tasksN = marked(taskCount, boundOf(tasksView), ctx.locale);
  const tasksWord = taskCount === 1 ? "task" : "tasks";
  let aiFact: Fact | undefined;
  if (copilotFiles > 0 && taskCount > 0)
    aiFact = fact("ai", [() => `${cop} made with Copilot, plus ${tasksN} Cowork ${tasksWord}`, () => `${cop} from Copilot Chat, and ${tasksN} Cowork ${tasksWord}`], [aiView, tasksView], [boundOf(aiView), boundOf(tasksView)]);
  else if (copilotFiles > 0) aiFact = fact("ai", [() => `${cop} made with Microsoft 365 Copilot`, () => `${cop} came from Copilot Chat`], [aiView], [boundOf(aiView)]);
  else if (taskCount > 0) aiFact = fact("ai", [() => `${tasksN} Cowork ${tasksWord}`, () => `${tasksN} Cowork ${tasksWord} in the mix`], [tasksView], [boundOf(tasksView)]);
  else if (coworkFiles > 0) aiFact = fact("ai", [() => `${marked(coworkFiles, boundOf(aiView), ctx.locale)} made with Cowork`], [aiView], [boundOf(aiView)]);
  else if (aiTotal > 0 && !aiSplit) aiFact = fact("ai", [() => `${marked(aiTotal, boundOf(aiView), ctx.locale)} made with Copilot or Cowork`], [aiView], [boundOf(aiView)]);

  // Two facts (type first, then where or when), plus the AI fact when there is one.
  const facts: Fact[] = [];
  const limit = aiFact ? 3 : 2;
  const push = (f: Fact | undefined) => {
    if (f && facts.length < limit && !facts.some((x) => x.text === f.text)) facts.push(f);
  };
  push(typeFact);
  push(aiFact);
  const pair = [locationFact, monthFact].filter((f): f is Fact => !!f);
  push(pair[pickIndex(ctx.seed, "files:second", pair.length)]);
  for (const f of [...pair, siteFact, createdFact]) push(f);
  const shownFact = (f: Fact | undefined): f is Fact => !!f && facts.includes(f);
  for (const f of facts) f.views.forEach(use);
  if (families.length) use(typeView);
  if (locations.length) use(locView);

  // ---- Copy ----
  const pw = ctx.period;
  const headline = chooseLine(ctx.seed, "files:h", [
    () => `${N} files created or edited`,
    () => `You created or edited ${N} files`,
    () => `${capitalise(pw.your)} in ${N} files`,
    () => `${N} files shaped by you`,
  ], null);
  const kicker = chooseKicker(ctx.seed, "files:k", [() => "Your files", () => "The paper trail", () => "Files in focus"], null);

  const shownBounds: Bound[] = [bound, ...facts.flatMap((f) => f.bounds)];
  const q = { lowerBound: shownBounds.includes("lower-bound"), estimate: shownBounds.includes("estimate") };
  const def = (label: string, v: MetricView | undefined) => (v ? `${label}: ${firstSentence(v.metric.definition)}` : undefined);
  // Search is a known limit, not missing data: say so once instead of marking every number "+".
  const capped = ctx.report.coverage.find((c) => c.source === "files")?.notes?.find((n) => /^Search results capped at \d+/i.test(n));
  const cappedAt = capped ? /capped at (\d+)/i.exec(capped)?.[1] : undefined;
  const searchNote = cappedAt
    ? `Files are found through Microsoft Search, which stopped after ${formatNumber(Number(cappedAt), ctx.locale)} results, so some of your files are likely missing`
    : [touched, ...used].some((v) => v.fromSearch)
      ? FILES_SEARCH_NOTE
      : undefined;
  return {
    scene: "files",
    kicker,
    headline,
    footnote: footnote(
      `Files: ${touched.metric.definition}`,
      families.length > 0 && def("File types", typeView),
      locations.length > 0 && def("Locations", locView),
      shownFact(siteFact) && def("Sites", siteView),
      shownFact(createdFact) && def("New files", createdView),
      shownFact(aiFact) && (copilotFiles > 0 || coworkFiles > 0 || aiTotal > 0) && def("Made with Copilot or Cowork", aiView),
      shownFact(aiFact) && taskCount > 0 && def("Cowork tasks", tasksView),
      shownFact(aiFact) && AI_USAGE_NOTE,
      FILE_NAMES_NOTE,
      SCALE_NOT_SCORE,
      q.lowerBound ? FILES_LOWER_BOUND_NOTE : q.estimate ? "Figures marked ~ are estimates" : undefined,
      searchNote,
    ),
    evidenceIds: [],
    provenance: provenanceOf(used.map((v) => v.metric.provenance)),
    shareable: true,
    data: {
      total,
      bound,
      families,
      locations,
      ...(peakMonth ? { peakMonth } : {}),
      facts: facts.map((f) => f.text),
    },
  };
}
