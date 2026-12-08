# The analytics engine

`@workwrapped/analytics` turns a normalised `Dataset` (Microsoft 365 metadata, optional snippets) into a
complete, schema-valid `WrappedReport`. It makes **no LLM calls, uses no embeddings, no network and no
paid services**, runs in Node and the browser, and is fully deterministic: the same dataset and options
always produce byte-identical output (the clock defaults to `dataset.acquiredAt`).

It is not monitoring or appraisal. It never ranks people's productivity, never treats message volume as
productivity, describes meetings as *scheduled* time, reports search-based file counts as lower bounds and
never invents achievements: every event is backed by evidence records from the user's own data.

## API

```ts
import { analyse } from "@workwrapped/analytics";
const report = analyse(dataset, {
  preferences,            // Partial<UserPreferences>
  weights,                // ranking weights (normalised to sum to 1)
  funnel,                 // { significant: {min,max}, highlights: {min,max}, research: {min,max} }
  thresholds,             // advanced tuning (see options.ts)
  projectOverrides,       // { merges, splits, renames, hidden } re-applied on every run
  now, runId, reportId,   // determinism
  mode,                   // default "analytics"
  planSlides,             // override the @workwrapped/story planner
});
```

Stages are exported for reuse by other providers. Each accepts a `Dataset` or a shared
`AnalysisContext` (`createContext(dataset, options)`), which memoises intermediate results:

| stage | returns |
|---|---|
| `computeMetrics(ctx)` | `Metric[]` (see [metrics.md](metrics.md)) |
| `discoverProjects(ctx)` | `{ projects, assignment (recordId→projectId), evidence, docs }` |
| `buildCollaboration(ctx, { projects, assignment })` | `{ collaborators, graph }` |
| `extractEvents(ctx, { assignment, projects })` | `{ events, evidence }` (unranked candidates) |
| `rankEvents(events, ctx, { projects })` | `{ events (scored), highlightIds, significantIds, researchIds }` |
| `selectAchievements(events, { highlightIds, projects, localDate })` | `Achievement[]` |
| `deriveThemes(ctx, { projects })` | `Theme[]` |
| `buildTimeline({...})` | `TimelineEntry[]` |

Manual project corrections are pure functions returning a new report (version + 1, shares, headlines,
timeline and slides refreshed): `mergeProjects`, `splitProject`, `renameProject`, `hideProject`,
`unhideProject`. For exact numbers after a split, re-run `analyse` with `projectOverrides.splits`.

Default weights: milestone 0.30, contribution 0.20, corroboration 0.15, project relevance 0.15,
quantitative outcome 0.10, uniqueness 0.10. Default funnel: significant 40–80, highlights 10–20,
research ≤ 8 — **targets and caps, never quotas**.

## Pipeline

1. **Context** — preferences (source toggles, content access, excluded people/keywords, after-hours),
   period bounds in the user's zone, identity resolution (id/email aliases, the shared participant rules
   in [Who counts as a person](#who-counts-as-a-person), external via `homeDomains`).
2. **Metrics** — see [metrics.md](metrics.md).
3. **Projects** (no embeddings)
   - *Documents*: one per normalised mail subject (RE/FW/[tags]/ticket refs/numbers stripped), meeting
     series (or ad-hoc subject), group-chat topic, Teams channel, file (name + site) and Planner plan.
     Titles only — bodies are never used, so metadata-only mode clusters identically.
     - A **Cowork task** (`FileRecord.coworkTask`, a folder under `Documents/Cowork/Tasks`) is a strong
       container, like a Planner plan: all of its files form one document, the task name supplies the
       title terms (file names add half-weight terms), and it names the cluster with weight 3.
     - A file's parent **folder** (`FileRecord.folder`) is a weaker container (naming weight 1, half-weight
       terms). Generic folders are ignored: Documents, Desktop, Attachments, Pictures, Recordings, Apps,
       Microsoft Copilot Chat Files, Shared, Shared Documents, General, Tasks, Cowork and root.
     - **Copilot Chat** output keeps one document per file; its file names count as title terms.
   - *Tokens*: stop-words plus a generic work vocabulary ("quick question", "catch-up", "notes",
     "tracker", …), people's names and the user's own organisation are removed.
   - *Anchors (must-link)*: project codes (`[ATLAS]`, ALL-CAPS words in ≥ 2 documents, minus generic
     acronyms such as ADR/RFP/API/UAT), ticket prefixes (`ATL-123` → `ATLAS` when unambiguous), explicit
     names ("Project Atlas", "Atlas Programme"), codes that abbreviate an explicit name (PHX → Project
     Phoenix), user aliases (`preferences.projectAliases`) and shared mail `conversationId`s.
   - *TF-IDF* vectors (terms appearing in one document only are dropped), then **agglomerative
     clustering with centroid linkage**. Two groups merge only if cosine ≥ 0.20 **and** either ≥ 2 shared
     terms carry the similarity, or a single shared term is *supported* by participant overlap
     (`Jaccard × (0.5 + 0.5 × temporal overlap) ≥ 0.3`). Participant overlap can only support a text
     link — it never causes a merge — and two groups with different project codes never merge.
   - *Qualification*: ≥ 8 records over ≥ 2 weeks, ≥ 2 people (or an anchor), and an anchor or ≥ 2
     documents of ≥ 2 signal kinds (or ≥ 3 documents). General chatter therefore never becomes a project.
     A Cowork task counts as an anchor here: it is work the user named, so with ≥ 8 files over ≥ 2 weeks
     it can stand as a project on its own. When its terms match an existing project it merges into it.
   - *Naming*: user alias → explicit "Project X" → container name (SharePoint site, Planner plan, Cowork
     task, Teams team, chat topic, series, folder) matching the cluster's keywords → most frequent distinctive bi/trigram →
     dominant code. Title-cased, acronyms preserved.
   - *Assignment*: records in project documents, plus an exclusive-anchor classifier for the rest
     (codes, and terms with ≥ 75% of their documents inside one project). For files the classifier reads
     the site, Cowork task, meaningful folder and file name.
   - Output: `activityByMonth`, `share`, `score` (activity, months active, signal diversity, people),
     signals, keywords, codes, aliases, representative evidence; `status: "inferred"`,
     `provenance: "heuristic"`.
4. **Collaboration** — direct-interaction rules (see metrics.md). Strength is time-distributed and
   recency-neutral: 40% share of months active, 25% consistency within the person's own span, 15% channel
   diversity, 20% log-saturating volume. Graph edges = co-participation in the same thread/series/chat
   (≥ 2 contexts, top 8 per person, weight normalised). Communities = deterministic weighted label
   propagation, labelled by the members' dominant project or shared series/thread.
5. **Events** — rule-based extraction from subjects, previews, chat/channel text, and artefact titles
   (ADR-…, retrospective, post-incident review).
   - ~60 trigger rules (`events/rules.ts`) for go-live, deployment, launch, completion, approval, sign-off,
     contract award, delivery milestone, issue resolution, customer feedback, recognition, promotion, new
     responsibility, certification, training, decision, business outcome, quantified improvement, savings,
     revenue. Subject matches weigh 1.5×; a record needs a type score ≥ 2. Automated senders may only
     produce certification/training events.
   - **Assertion detection** (`events/assertion.ts`), per trigger, within its clause (split on `; : —`
     and ", so/but"), looking ~7 words back and 6 forward: negated (not, won't, didn't, postponed,
     delayed…) > proposed ("Proposal:", should we, trailing "?") > tentative (hopefully, maybe, might) >
     planned (plan to, will, next Friday, scheduled, expected) > weak conditional (if, could) > completed
     (past-tense trigger or completion cue: is/was/today/successful/✅). Announcements ("delighted to
     announce … will lead") make role changes completed. Only "completed" can become confirmed/likely.
   - **Quantities**: percentages, money with period (`€85,000 per year` → 85000 EUR/year), counts of
     known nouns (`120 pipelines`, `200 users`, `4 hours saved per user per week`); times, ticket ids,
     severities and versions are ignored.
   - **Contribution**: sent by you with "I led/coordinated/identified…" → led; sent by you → contributed;
     "thank you Niamh for leading", "great work leading", "Niamh will lead" → led; credited by name or as
     "you/your" in a small thread → contributed; on To of a small thread → participated; distribution
     list/broadcast → mentioned.
   - **De-duplication**: candidates merge (union-find) when they share a mail thread (≤ 14 days), or are the
     same family (release, completion, decision, …) and within 7 days with similar titles, the same project
     within 3 days, or (project unknown) within 2 days with shared participants. Thanks/feedback within 2
     days of a same-project milestone joins it; undated artefacts (ADR, launch comms) and completed
     artefacts (retrospectives) within −7…+14 days support it. Different assertions never merge, so a plan
     and the later go-live stay distinct. Merged candidates share a `clusterKey` and all evidence.
   - **Confidence** (separate from importance): completed = 0.4 + 0.2 distinct sources + 0.2 distinct
     senders + 0.1 specificity (quantities, ADR-ids, times, quoted names) + 0.1 direct + up to 0.1
     supporting artefacts → confirmed ≥ 0.75, likely ≥ 0.5, else possible. A single uncorroborated item
     that never states your role (you are only a recipient) is capped at possible. Negated → contradicted;
     planned/proposed/tentative → unverified; broadcast-only ("mentioned") → unverified. Nominations and
     shortlistings are not awards: their assertion is "unknown" (outcome pending).
   - **Evidence**: one record per supporting item with deep link; excerpt (≤ 280 chars, the trigger
     sentence) only with snippet consent.
6. **Ranking** — importance = weighted milestone, contribution, corroboration, project relevance,
   quantitative outcome and uniqueness (rarity of the type × quietness of the month). Highlights are
   chosen from completed, confirmed/likely, personally-involved events: monthly processing (top 3 per
   month) → quarterly consolidation (top 6 per quarter) → annual selection that (1) keeps every month's
   best event above 0.45 importance, including quiet months, (2) keeps rare high-value outcomes,
   (3) fills by importance with no project above 40% of highlights. There is no recency term.
   High-importance events with weak confidence become research candidates (≤ 8).
7. **Achievements** — category per type (milestone / problem-solved / impact / recognition / growth, one
   off-project highlight as *unexpected*), deterministic headline (≤ 60 chars) and story templates without
   excerpts (share-safe), provenance "heuristic".
8. **Themes** — salient title terms (log records × IDF, in ≥ 2 documents, excluding project names/codes
   so themes are cross-cutting), grouped by document co-occurrence (Jaccard ≥ 0.34), labelled by adjacent
   bigram or head term. Trend: seasonal (short burst), rising (second-half mean ≥ 1.5× first), fading
   (≤ 0.67×), else steady.
9. **Timeline** — highlights, first activity and peak month of the top projects, new collaborators by
   month.
10. **Slides** — `planSlides` from `@workwrapped/story` (failures fall back to `[]`). The narrative is
    left empty for the story templates and AI providers.

## Who counts as a person

One classifier decides who can be a collaborator: `classifyParticipant` in
`packages/schema/src/participants.ts`. Acquisition (`@workwrapped/graph`) stamps each `Person.kind` with
it, and analysis re-checks every participant with the same rules, so a dataset stored before a rule
existed still benefits. It is deliberately conservative: a participant stays a person unless the
address or display name clearly says otherwise.

| Kind | Recognised by |
|---|---|
| `bot` | Teams application identities; automated addresses (no-reply, notifications, mailer-daemon and the like) and automated subdomains; Microsoft service mailboxes; AI meeting notetakers and recorders (by name, vendor or domain); mail sent "via" a product |
| `service` | Service mailboxes, and placeholder or test accounts |
| `group` | Distribution lists and group addresses (`all-*`, `*-guild`), and list names without an address |
| `organisation` | Role and shared mailboxes (sales@, support@) unless the display name is a person's; brand and organisation names |
| `person` | Everyone else |

- **Whole domains are never blocked.** Real people work at microsoft.com and github.com, so the rules
  match the shape of the address's local part or the display name instead. An address that spells its
  display name ("pedro.sales" for Pedro Sales) is a person even when a word in it looks like a role.
- **The person's own other accounts are not collaborators.** `meAliasMatcher` recognises their id,
  mail and aliases (`otherMails`, `proxyAddresses`, guest UPNs decoded), a sender with their full
  display name, and, for a participant without a real display name, an address whose local part
  contains both their first name and surname.
- **Guests read as people.** Guest UPNs (`...#EXT#@...`) are decoded to the original address, which is
  what the story shows, never the raw `#EXT#` string.
- Non-people are kept out of every people metric and scene (circle, connections, new connections, the
  summary). Automated mail is still read, compactly, because certification and milestone mail often
  comes from no-reply senders.

## Results on the synthetic demo year (`generateDemoDataset()`, 9,803 records)

- All 13 planted achievements detected as completed candidates of the expected type, each as exactly one
  event (Atlas go-live: 3 messages + retrospective → 1; lakehouse completion: 2 → 1; Sev 1: 2 + PIR → 1).
  Candidate recall 1.0, highlight recall 1.0, highlight precision 1.0 (13 highlights, all ground truth).
- Traps: planned go-live → planned; "will not happen" → negated; "not planning to sign off" → negated;
  "Hopefully… by Christmas" → tentative; "Proposal: should we…?" → no candidate; the all-staff launch
  newsletter → contribution "mentioned", confidence "unverified", not a highlight or story moment.
- Projects: Project Atlas, Lakehouse Migration, Copilot Pilot, Observability Platform RFP, plus a small
  "Platform Guild" workstream (series + leadership announcement). Architecture Review Board, interview
  panels, brown bags and chatter stay unassigned.
- Quiet August keeps the Sev 1 resolution in the highlights. 23 slides plan successfully.
- New collaborators: the four Copilot pilot people (first met through the pilot from July) plus the two
  Northwind contacts first met in the March RFP.
- Research candidates: 4, exactly the planted weak-evidence scenarios (a renewal email that never mentions
  your role, a subject-only board approval, an unsourced "cut support costs by about a third" chat, an
  award nomination). All are "possible"/"unverified", importance ≥ 0.5, and none displaces a highlight.
- ≈ 0.4–0.5 s for the full year on a laptop (Node 24).

## Limitations

- Rules are English-centric; other languages need rule packs.
- Without snippets (metadata-only) assertions come from subjects alone; neutral subjects are "unknown".
- Code detection needs ALL-CAPS codes or [TAGS]; projects known only by a lower-case word rely on TF-IDF.
- The new-collaborator rule depends on retention (see metrics.md).
