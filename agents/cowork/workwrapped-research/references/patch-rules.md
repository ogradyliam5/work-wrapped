# Mapping research findings to an IntelligencePatch

The authoritative contract is `intelligence-patch.schema.json` (generated from
`packages/schema/src/patch.ts`). WorkWrapped validates every patch against that schema **and** against
the current report (ids, evidence, provider authority) before applying it. Metrics are never patchable.

## Envelope

| Field | Value |
|---|---|
| `schemaVersion` | `"1.0.0"` |
| `patchId` | `cowork-{reportId}-{yyyyMMddHHmm}` |
| `reportId`, `basedOnVersion` | copied from the handoff |
| `provider` | `"cowork"` (B2 harness agent uses `"copilot-harness"`) |
| `createdAt` | ISO 8601 with offset, e.g. `2026-12-06T11:02:00+00:00` |
| `topics` | 1-4 short labels, e.g. `"Atlas migration go-live"` |
| `operations` | at most 60; in practice <= 12 |
| `evidence` | new evidence only; `provider: "cowork"`; `excerpt` <= 280 chars and only when snippets are allowed |
| `cost` | `{ id, runId, provider: "cowork", unit: "copilot-credits", quantity, estimatedGbp, observed: false, notes, at }` |
| `notes` | <= 2000 chars, plain language |

## Outcome -> operation

| Research outcome | Operation | Key fields |
|---|---|---|
| Event confirmed, employee's role clear | `update-event` | `changes.confidence: "confirmed"`, `changes.verification: "verified"`, `changes.contribution`, `changes.personalContribution`, `changes.documentedOutcome`, `addEvidenceIds`, `rationale` |
| Event confirmed by 2+ independent sources but role only partly clear | `update-event` | `confidence: "likely"`, `verification: "corroborated"`, keep `uncertainties` |
| Team achievement, employee participated | `update-event` | `contribution: "participated"`, `personalContribution` states the team context ("Part of the 6-person cutover team") |
| Measurable impact documented | `update-event` | `changes.businessImpact`, `changes.quantities` (max 6, each `{ value, unit, text }` quoted from evidence) |
| Date outside the period, or did not happen, or planned only | `reject-event` | `reason`, `contradictingEvidenceIds` |
| Evidence conflicts but is not conclusive | `update-event` | `confidence: "possible"` or `"contradicted"`, `verification: "disputed"`, list the conflict in `uncertainties` |
| Material milestone found inside a selected topic but missing from the report | `add-event` (max 2) | full event: `id` (`evt_cw_{n}`), `date`, `month` (`YYYY-MM`), `type`, `title`, `description`, `assertion`, `contribution`, `evidenceIds` (>= 1), `sourceTypes`, `confidence`, `verification`, `provider: "cowork"`, `provenance: "premium-ai"`, `clusterKey`, `uncertainties` |
| Evidence shows the real project name | `rename-project` | `name` (2-80 chars), optional `summary`, `rationale` |
| Narrative clearly improved by verified facts | `set-narrative` | only `project-story` for a researched project, <= 900 chars; never invent |

Never emit `set-archetype` from Cowork research.

## Contextual scores (optional)

`update-event.changes.contextualScores` may be set when evidence supports it. All eight values are
required in `[0, 1]`: `businessImpact`, `personalContribution`, `strategicSignificance`, `outcome`,
`stakeholderRelevance`, `corroboration`, `novelty`, `total`. Use `total` = the mean of the other seven,
rounded to two decimals. Omit the object rather than guessing.

## Wording

- Titles 3-140 chars; descriptions <= 1200; `personalContribution`, `documentedOutcome`,
  `businessImpact`, `rationale`, `reason` <= 600; each uncertainty <= 300 (max 8).
- Write in the second person only in narrative (`"You led..."`); event fields are neutral
  (`"Led the cutover runbook and go/no-go call"`).
- Quote numbers exactly as they appear in evidence; include the unit and the source in `text`.
