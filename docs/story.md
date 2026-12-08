# Story planner (`@workwrapped/story`)

The story planner turns a `WrappedReport` into an ordered list of `WrappedSlide`s. It is
deterministic and uses no AI. Every story goes through the same planner, whether it was built
in the browser or on the server, and whether or not Copilot has reworded it. Validated Copilot
narrative is used when it is present, and the template copy is written to stand on its own when
it isn't. A story has at most 15 scenes.

```ts
import { planSlides, periodWords, deriveArchetype, lookingAhead, planShareOptions, buildSummaryStats, formatNumber, formatHours } from "@workwrapped/story";

const slides = planSlides(report, { preferences: { showArchetype: true } }); // at most 15 scenes
```

| Export | Purpose |
| --- | --- |
| `planSlides(report, opts?)` | Ordered, validated slides following `SCENE_ORDER`. `opts.maxScenes` caps the count; it defaults to 15 (`DEFAULT_MAX_SCENES`), and `Infinity` plans every scene the data supports. Intro, summary and share are always kept. `opts.preferences` is a `Partial<UserPreferences>`. |
| `periodWords(period)` | How the story names its period (see [Period wording](#period-wording)). |
| `deriveArchetype(report)` | Work-style archetype from observable work signals, or `undefined` when they are weak. |
| `lookingAhead(report)` | Two to four reflective suggestions from the data, phrased as invitations. |
| `planShareOptions(slides)` | Share options for shareable slides. Nothing that names colleagues is pre-selected. |
| `buildSummaryStats(report)` | Up to six `{ label, value }` stats, source-diverse (see the summary scene). Lower bounds show `+`, estimates show `~`. |
| `SUMMARY_SOURCES` | The summary card's sources in priority order: people and projects, meetings, mail, chat, files, tasks, channels. |
| `FILES_MIN_TOUCHED` | The files scene needs at least this many files (5). |
| `formatNumber(n, locale)`, `formatHours(h)` | Locale number formatting and readable durations. |
| `STORY_METRIC_IDS` | The metric ids the planner reads (see below). |

## Principles

- **Never pad.** A scene appears only when the data supports it. A sparse report gets a
  shorter story. It does not get empty or invented slides.
- **Only real moments.** Moment scenes use only events where:
  - `assertion` is `"completed"`;
  - `verification` is not `"rejected"` or `"disputed"`;
  - `reviewState` is not `"hidden"` or `"rejected"`;
  - `confidence` is at least `"possible"`, where the order is contradicted < unverified < possible < likely < confirmed. An event the user accepted or edited also qualifies, unless it is contradicted.
  - Events on hidden projects, and events that match an excluded keyword, are dropped.
  - Events are de-duplicated by `clusterKey`.
- **Uncertainty stays visible.** Items keep their own `confidence`, so the UI can mark
  `"possible"` items as unconfirmed. Every moment scene also needs at least one *strong*
  anchor: confidence of `"likely"` or higher, or chosen by the user. Lists that carry no
  confidence field (timeline, project milestones) only hold strong items.
- **Volume is not productivity.** Activity scenes say "a sense of scale, not a score".
  Meeting time is always *scheduled* time and never "attended" time.
- **People are never ranked.** Regular collaborators are picked by consistency, then shown
  alphabetically. New collaborators are shown in the order you first worked together.
  Circle dots are sized by steadiness, and the footnote says this is "not importance".
- **Projects.** Hidden projects never appear. Merged projects roll up into their target:
  activity, share, collaborators, evidence and narrative stories all move across. User
  `projectAliases` rename a project or merge it into another.
- **Files.** File names are never shown in any slide. The files scene may name a SharePoint/Teams site,
  unless it matches a hidden project, an excluded keyword or an excluded person. A Cowork task's name can
  appear as a project name (via analytics project discovery): it is the user's own label for the work.
  Copilot and Cowork figures describe tool use, never productivity.
- **Provenance and evidence.** Each slide's `provenance` lists the provenance of every
  contributing fact: metrics, events, achievements, projects, themes and narrative.
  `evidenceIds` lists the evidence for contributing events, plus up to 5 evidence ids per
  project on top-projects and up to 25 on biggest-project.
- **Determinism.** The planner never reads the clock or uses `Math.random`. Copy variants
  are seeded by `reportId|userId|scene|slot`, and palettes by `reportId|period`.

## Period wording

A story covers whatever period the person chose, so no copy says "this year" on its own. `periodWords`
gives every scene the right words for the period:

| Period | `your` | `title` | `span` | `next` |
| --- | --- | --- | --- | --- |
| Calendar year 2026 | your 2026 | 2026 | year | 2027 |
| The last 12 months | your last 12 months | The last 12 months | year | the year ahead |
| The last 6 months | your last 6 months | The last 6 months | period | the months ahead |
| Named: "Promotion period" | your promotion period | Promotion period | period | the months ahead |
| Named: "Atlas launch" | your Atlas launch | Atlas launch | period | the months ahead |
| Plain dates, March to August 2026 | your March – August 2026 | March – August 2026 | period | the months ahead |

- A name keeps its own capitals unless its first word is a common word ("Promotion", "Review",
  "Project", ...), which is lowered so it reads naturally mid-sentence.
- "Year" wording ("You grew this year, too") is used only for a calendar year or the last 12 months;
  other periods read "in this period".
- The Intro and Summary show the year of the period's end in the dot-matrix display, and the
  report hub's title reads "Niamh's last 12 months", "Niamh's 2026" or "Niamh's Atlas launch".

## Copy

- Every scene has 3 or more headline phrasings and 3 kicker phrasings. One is chosen per
  report with a seeded hash, so different users read different words. A phrasing that
  doesn't apply to the data, or that is longer than 60 characters, is skipped. If none
  fits, the headline is cut on a word boundary with "…". Headlines are at most 60
  characters and kickers at most 40.
- Numbers use `report.user.locale`. "At least N" is only for a real gap: a metric whose
  completeness is `partial`, or one of whose sources has partial coverage (it stopped partway, lost
  history to retention, or was refused). The footnote then says "Some history wasn't available".
  Estimates read "about N".
- A count that is a lower bound only because it comes from search (files) is not marked "at least":
  the files scene says once, in its footnote, that "Files are found through Microsoft Search, which can
  miss a few, so the real number may be slightly higher" (or, when search stopped at its cap, how many
  results it read).
- The files scene and the summary card mark real-gap lower bounds with a `+` ("455+", rounded down, so
  11.8 reads "11+") and estimates with `~`, and their footnote says "Figures with a + are lower bounds".
- Footnotes carry each metric's `definition`, completeness notes, and the definitions of
  any comparisons.
- Comparisons are approximate and say so:
  - Dublin to New York flight ≈ 7.5 h
  - average marathon finish ≈ 4.5 h
  - working week = 37.5 h
  - feature film ≈ 2 h
  - per working day = Monday to Friday

  Copy contains no quotes from published works and no brand references.

## Palettes

- Each scene gets a palette from a seeded order (`reportId|period.start|period.end`).
- Adjacent slides never share a palette. The palette two slides back is also avoided.
  Among the allowed palettes, the least-used one wins.
- `defining-achievement` is always `ember` or `mono`. Those two palettes are kept for it,
  so the big reveal always stands out.
- `summary` gets a signature palette, derived from the label of the top theme. If there
  are no themes, it uses the top project, then the report id.

## Metrics read

Ids are matched case- and punctuation-insensitively. A few aliases are also accepted (see
`src/metrics.ts`). A metric is ignored when its primary source is denied, unavailable,
not requested, errored, or turned off in preferences.

| Key | Canonical id | Used by |
| --- | --- | --- |
| mailSent | `mail.sent` | year-in-motion, summary |
| chatSent | `chat.sent` | year-in-motion, summary |
| channelPosts | `channel.posts` | year-in-motion, summary |
| meetingCount | `meetings.count` | year-in-motion, meeting-marathon |
| meetingHours | `meetings.hours` | meeting-marathon, summary |
| meetingSeries | `meetings.recurringSeries` | meeting-marathon |
| meetingsOrganised | `meetings.organised` | archetype (orchestrator) |
| filesTouched | `files.touched` (`breakdown` keyed `YYYY-MM`) | year-in-motion, files, summary |
| filesCreated | `files.created` | files |
| filesByType | `files.byType` (`breakdown` keyed by file family, or family labels) | files |
| filesByLocation | `files.byLocation` (`breakdown` keyed `onedrive` / `sharepoint` / `teams` / `unknown`) | files |
| filesTopSites | `files.topSites` (`breakdown`: site name → files) | files |
| filesMadeWithAi | `files.madeWithAi` (`breakdown` keyed `copilot-chat` / `cowork`) | files |
| coworkTasks | `cowork.tasks` | files |
| tasksCompleted | `tasks.completed` | year-in-motion, summary, archetype (finisher) |
| collaboratorsTotal | `collaborators.total` | circle, summary |
| collaboratorsNew | `collaborators.new` | new-connections, summary, archetype, looking-ahead |
| activityByMonth | `activity.byMonth` (`breakdown` keyed `YYYY-MM`) | rhythm |
| activityByWeekday | `activity.byWeekday` (`breakdown` keyed `0`–`6`, 0 = Sunday, or day names) | rhythm |

## Scene catalogue

| # | Scene | Data used | Omitted when | Copy (examples of the phrasings) |
| --- | --- | --- | --- | --- |
| 1 | intro | `user.firstName`, `period.label`, `narrative.intro`, coverage | never | "{First}, your {period} is wrapped", "Ready, {First}? Here's your {period}", "{First}, let's unwrap your {period}". The tagline is "Your work. Your impact. Your year.". An AI intro of 60 characters or less becomes the headline. A longer one becomes the tagline, and the brand line moves to the kicker. The footnote lists the sources that were and weren't included. |
| 2 | year-in-motion | Count metrics from mailSent, chatSent, meetingCount, channelPosts, filesTouched and tasksCompleted, each above 0 and from an available source. Received mail is never counted. | fewer than 2 counts | "{N} moments of work in motion", "Your year moved through {N} moments", "{N} emails and meetings". Comparison: "roughly X a working day". |
| 3 | meeting-marathon | meetingHours (at least 1), meetingCount (at least 1), meetingSeries | calendar coverage unavailable, denied, not requested or errored, or calendar turned off in preferences; or a metric is missing | Every headline says **scheduled**: "{H} of scheduled meetings", "{N} scheduled meetings this year". The footnote says, once, that it is "not proof of attendance". Comparisons are defined in the footnote. |
| 4 | rhythm | activityByMonth, or else the sum of monthly breakdowns of the count metrics; activityByWeekday (optional) | fewer than 3 active months | "{Month} was your busiest month", "Peak season: {Month}", "{Month} peaked, and {Weekday}s set the pace". The footnote says "not a measure of effort". |
| 5 | files | filesTouched (the number and its month breakdown), filesByType, filesByLocation, filesTopSites, filesCreated, filesMadeWithAi, coworkTasks | the files source is off (not requested, denied, unavailable, errored or turned off in preferences), or fewer than 5 files | Headline (a `+` only for a real gap; search-based counts are footnoted instead): "455+ files created or edited", "You created or edited 455+ files", "Your {period} in 455+ files", "455+ files shaped by you". Up to two facts, plus one about AI-made files when there is one: the type fact ("Mostly Word documents" only when one family is a majority; "Word documents first, then Excel spreadsheets" when the top family has 25% or more; never when the top family is other), then the AI fact ("12+ made with Microsoft 365 Copilot", "9 Cowork tasks", "12+ made with Copilot, plus 9 Cowork tasks"), then a seeded choice of where they lived ("All of them lived in OneDrive" at 100%, "Most of them lived in OneDrive" at 50% or more, "SharePoint was their most common home" at 30% or more; never for unknown) or when they peaked ("Your busiest file month was September", needs 3 or more active months), and finally the busiest site (only when it strictly leads, has 2 or more files, and doesn't match a hidden project, an excluded keyword or an excluded person) or new files ("121+ of them were brand new"). File names are never shown. The footnote carries the definitions of what is shown, "File names are never shown", "not a score", "not how productive you were" for AI figures, the search note and, for a real gap, the `+` note. |
| 6 | circle | collaboratorsTotal (minus excluded people), the top 24 collaborators, graph edges and communities | fewer than 5 people, or fewer than 3 listed | "{N} people in your working world", "You worked directly with {N} people", "{N} people across {C} circles of work" |
| 7 | connections | Collaborators with 4 or more active months and 10 or more direct interactions. The 5 steadiest are shown alphabetically. | fewer than 3 such people | "Your steadiest collaborators of {period}", "{n} collaborators, month after month". The footnote says "isn't a ranking". |
| 8 | new-connections | collaboratorsNew (or `isNew`), up to 8 people in order of first month | fewer than 3 new people | "{N} new collaborators joined your story", "You started working with {N} new people" |
| 9 | top-projects | Up to 5 visible projects with share or activity above 0 | fewer than 2 | "Your year, told in {n} projects", "Top of the bill: {name}". The footnote explains how projects are grouped and flags inferred ones. |
| 10 | biggest-project | The top visible project, its peak month, collaborators, keywords, and strong milestone, impact and problem-solved moments (not the defining one) | no project, or active in fewer than 2 months | "{name} was your biggest story", "All roads led to {name}". The story comes from `narrative.projectStories` (any merged member), then `project.summary`, then one of 3 templates. |
| 11 | project-journey | Monthly series for up to 4 projects | fewer than 2 projects, or fewer than 3 active months | "How your projects rose and fell", "From {early peak} to {late peak}" |
| 12 | standout-moments | Milestone-category moments, up to 5, shown by date. The defining moment is held back. | fewer than 2, or no strong anchor | "{n} moments that stood out", "Your highlight reel: {n} big moments" |
| 13 | problems-solved | Problem-solved moments, up to 4 | none, or no strong anchor | "{n} knots you helped untangle", "Problems met their match" |
| 14 | impact | Impact moments (business-outcome, quantified-improvement, savings, revenue, or achievement category `impact`), up to 4. The quantity comes only from `event.quantities` and is never invented. | none, or no strong anchor | "The difference your work made", "{n} outcomes you were part of" |
| 15 | recognition | Recognition and customer-feedback moments, up to 4. The quote is an excerpt from received evidence. | no recognition with confidence of `likely` or higher (or user-chosen) | "People noticed, and said so", "Credit where it's due". The slide is `shareable: false` when it quotes colleagues. |
| 16 | themes | Up to 6 themes with weight above 0, minus excluded keywords | fewer than 3 | "Your year in {n} themes", "{top} was the thread running through it", "{rising} was on the rise" |
| 17 | growth | Promotion, certification, training and new-responsibility moments | none, or no strong anchor | "You grew this year, too", "New skills, new chapters" |
| 18 | unexpected | One strong moment: an achievement with category `unexpected`, or type `other` with uniqueness of 0.6 or more, or a leftover milestone with uniqueness of 0.75 or more | none | "Remember this one?", "Not every highlight was planned". `whyInteresting` is built from facts: outside all projects, happened in a quiet month, or nothing else like it. |
| 19 | work-style | `narrative.archetype`, or else `deriveArchetype` | `showArchetype` is false, or no archetype | "Your {period} work style: {label}", "Work style unlocked: {label}". The footnote lists the basis and says "not an assessment". |
| 20 | milestones-timeline | `report.timeline`, filtered: ineligible or not-strong events, hidden projects, excluded people and keywords are removed. If the timeline is empty, strong moments are used. Up to 12 entries. | fewer than 3 entries, or fewer than 2 months | "Your year, milestone by milestone", "{n} milestones from {Jan} to {Dec}" |
| 21 | defining-achievement | The top strong moment, with achievements by rank first, then importance. Category `unexpected` is not eligible. Up to 4 alternatives. | no moment with confidence of `likely` or higher that the user hasn't chosen | The headline is the achievement headline or the event title. The story is `achievement.story`, or else a template plus the documented outcome plus the user's contribution ("You led it."). The palette is ember or mono. |
| 22 | looking-ahead | `narrative.lookingAhead`, or else `lookingAhead()`. Sources: rising themes, projects with 35% or more of their activity in the last 3 months, 3 or more new collaborators, a steady theme, a growth moment, and the biggest project. | `showLookingAhead` is false, or fewer than 2 suggestions | "A few sparks to carry into {next}", "Where could {next} take you?". Suggestions are invitations, for example "…Could it be a thread worth following into 2027?" |
| 23 | summary | `buildSummaryStats` (source-diverse: people and projects, meetings, mail, chat, files, tasks and channels each get one stat, in that order, before any source gets a second; so files always appear when `files.touched` is above 0), the top 3 projects and themes, 3 regulars in alphabetical order, the archetype, the defining title, and `narrative.yearSummary` | never | "That was your {period}, {First}", "{First}'s {period}, wrapped". An AI year summary that fits becomes the headline. If its first sentence is 140 characters or less, that sentence becomes the kicker. The palette is the signature palette. |
| 24 | share | `planShareOptions(slides)` | never | "Pick the moments you want to share". The footnote says "Nothing is shared unless you choose it". |

A story has at most 15 scenes by default. When `maxScenes` forces a cut, optional scenes are dropped in this order: unexpected,
project-journey, looking-ahead, milestones-timeline, growth, problems-solved, themes,
rhythm, files, new-connections, connections, recognition, impact, meeting-marathon, work-style,
biggest-project, standout-moments, circle, top-projects, year-in-motion and
defining-achievement.

## Fixtures

- `src/fixtures/report.fixture.ts`: **Niamh Byrne at Contoso, 2026**. This is a rich,
  analytics-only report that supports all 24 scenes. It also holds planned, negated,
  contradicted, rejected, disputed, hidden, user-rejected, proposed, unverified and
  hidden-project events. None of these may ever appear in a slide.
- `src/fixtures/sparse.fixture.ts`: **Jordan Reilly**, mail and calendar only.
  - Teams chat and files were denied, and Planner was unavailable.
  - The calendar has a retention gap.
  - There are 2 new collaborators and 3 events.
  - The planner produces a 13-scene story.
