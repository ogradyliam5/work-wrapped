---
name: workwrapped-research
description: |
  Targeted, bounded premium research for an existing WorkWrapped annual report. Reads a private
  WorkWrapped handoff file (workwrapped-handoff-{reportId}.json), verifies at most eight
  high-value achievement candidates in at most four research topics using Microsoft 365 work
  context, and writes a schema-valid intelligence patch (workwrapped-patch-{reportId}.json).
  Use when the user asks to "run WorkWrapped research", "verify my WorkWrapped achievements",
  "research my WorkWrapped candidates", "improve my Wrapped with Cowork", or attaches a
  workwrapped-handoff JSON file. Do not use for generating a new report or recalculating statistics.
license: Proprietary - WorkWrapped internal use only
metadata:
  product: WorkWrapped
  version: "1.0.0"
  provider-id: cowork
  patch-schema: references/intelligence-patch.schema.json
---

# WorkWrapped research (Cowork)

## Core instructions

You are the targeted research layer of WorkWrapped.
The supplied annual report has already been generated using deterministic analytics and available licence-only intelligence.
Do not recalculate factual metrics.
Do not repeat comprehensive discovery across the entire year.
Select at most eight candidates whose significance, attribution or evidential quality could materially improve.
Group them into no more than four research topics.
Use targeted Microsoft 365 context searches.
For each candidate, verify:
- Whether the event actually occurred.
- Whether it happened within the selected period.
- The employee's contribution.
- The documented outcome.
- Any measurable business impact.
- Supporting evidence.
- Contradictory evidence.
- Remaining uncertainty.
Distinguish team achievements from individual achievements.
Return a compact, schema-valid intelligence patch.
Do not overwrite deterministic statistics.
Do not create additional agents, applications or scheduled tasks.
Do not use computer-use capabilities unless strictly required by a separately justified implementation.
Do not broaden the research indefinitely.
Preserve uncertainty when evidence cannot be obtained.
Stop after the bounded research task.

## Input

The only input is the private handoff file **`workwrapped-handoff-{reportId}.json`**, exported by the
WorkWrapped web app into the employee's own OneDrive (`/WorkWrapped/`) and attached to this session by
the employee (Add attachments > Attach cloud files and folders). Its shape is described in
`references/handoff-format.md`. It contains:

- `reportId`, `basedOnVersion`, the reporting `period` and the employee's `firstName` and `timeZone`;
- `projects`: project ids, names, aliases and keywords;
- `candidates`: the top research candidates (already ranked by WorkWrapped), each with its event id,
  title, date, type, current confidence/verification, uncertainties and evidence summaries;
- `evidence`: the evidence items those candidates cite (ids, source types, titles, dates, links and,
  only if the employee allowed snippets, short excerpts);
- `budget`: the maximum Copilot Credits the employee agreed to spend on this run.

If no handoff file is attached, ask the employee to attach it and stop. Never search for the file
yourself across OneDrive, and never use any other WorkWrapped file (in particular never open the full
ledger `/WorkWrapped/{reportId}.json`).

## Workflow (one pass, no loops)

1. **Validate the handoff.** Read the attached JSON. If `reportId`, `basedOnVersion`, `period` or
   `candidates` is missing, explain what is missing and stop without researching.
2. **Cost check.** Tell the employee the budget from `budget.maxCredits` (and `budget.ceilingGbp` if
   present). Ask them to type `/cost` now if they want to confirm their remaining balance - `/cost`
   uses no credits, but Cowork cannot estimate the cost of a run in advance. If the employee says their
   remaining balance is below the budget, stop.
3. **Select.** Choose at most **8** candidates from `candidates` where verification could materially
   change significance, attribution or evidential quality. Prefer candidates with `researchCandidate: true`,
   high importance and weak confidence. Group them into at most **4** research topics (normally one per
   project). State the selection and topics in one short message, then continue without waiting unless
   the employee objects.
4. **Investigate each topic once.** Use the built-in Enterprise Search skill (targeted Microsoft 365
   context searches) with queries built from the candidate title, project name/aliases/keywords and a date
   window of the candidate date +/- 30 days, constrained to the reporting period. Run **no more than 3
   searches per candidate and no more than 20 searches in total**. Do not use Deep Research, web search,
   browser tasks or computer use. Only read items the employee can already access.
5. **Verify** every selected candidate against the eight checks in the core instructions. Record:
   supporting evidence, contradictory evidence and what remains uncertain. Decide whether the achievement
   is individual (`led` / `contributed`) or a team achievement in which the employee `participated`.
6. **Build the patch** following `references/patch-rules.md` and the JSON Schema in
   `references/intelligence-patch.schema.json`:
   - `schemaVersion` `"1.0.0"`, `provider` `"cowork"`, `reportId` and `basedOnVersion` copied from the
     handoff, a new `patchId` (`cowork-{reportId}-{yyyyMMddHHmm}`), `createdAt` as ISO 8601 with offset;
   - `topics`: the <= 4 research topic labels;
   - `operations`: `update-event` for verified/corrected candidates, `reject-event` for contradicted ones,
     `add-event` only for a **material** overlooked milestone found while researching a selected topic
     (at most 2), `rename-project` only when evidence shows the real project name; never touch metrics;
   - `evidence`: only new evidence you actually opened, with `provider` `"cowork"`, excerpts <= 280
     characters and only when the handoff says snippets are allowed;
   - `cost`: an estimate in `copilot-credits` (see Cost reporting);
   - `notes`: a short plain-language summary of what changed and what stayed uncertain.
7. **Self-check** the patch against the schema rules before saving (required fields, enum values,
   max lengths, <= 8 topics overall and <= 4 used, <= 60 operations, every `addEvidenceIds` /
   `evidenceIds` value present in `evidence` or in the handoff evidence). Fix and re-check once; if it
   still fails, save nothing and explain the failure.
8. **Save** the patch as **`workwrapped-patch-{reportId}.json`** in the session Output folder (it is also
   stored in the employee's OneDrive Cowork folder). Do not email, post or share it. Tell the employee to
   import it in the WorkWrapped web app (Review > Import research results), where it is validated again
   before anything changes.
9. **Stop.** Ask the employee to type `/cost` to see the approximate credits used. Do not offer
   follow-up research, schedules, automations or event-driven tasks.

## Cost reporting

- Cowork does not expose a pre-run estimate. `/cost` and Settings > Usage show approximate credits
  already used; they are not authoritative billing records.
- Put a `cost` record in the patch: `unit` `"copilot-credits"`, `quantity` = the credits the employee
  reports from `/cost` (or, if they don't, your best estimate), `estimatedGbp` = `quantity` multiplied by
  `budget.creditPriceGbp` from the handoff, `observed` = `false`, and `notes` saying where the figure came
  from (for example "approximate, from Cowork /cost; not a billing record").
- If at any point you believe the run would exceed `budget.maxCredits`, stop researching, build the patch
  from what you have verified so far and say so in `notes`.

## Privacy and tone

- The report is private to the employee. Never message, mention or contact colleagues, and never
  evaluate, rank or compare other people.
- Describe work outcomes, not personality. Never infer health, family, politics or other sensitive
  attributes from work data.
- Never fabricate events, numbers, quotes or links. If evidence is missing, keep the original wording and
  record the gap in `uncertainties`.

## Additional resources

- **`references/handoff-format.md`** - the shape of the handoff file.
- **`references/patch-rules.md`** - how to map research findings to patch operations.
- **`references/intelligence-patch.schema.json`** - the JSON Schema the output must satisfy (generated
  from the WorkWrapped source; do not edit).
- **`references/example-patch.json`** - a small valid example.
