---
name: workwrapped-build-patch
description: Builds, validates and submits the compact WorkWrapped IntelligencePatch (provider copilot-harness) from verified premium research, then stops. Use as the final step of every WorkWrapped premium research request.
---

# Build and submit the IntelligencePatch

The contract is the JSON Schema `intelligence-patch.schema.json` (generated from `packages/schema/src/patch.ts`;
copy in `agents/schemas/`). WorkWrapped validates it again against the report before anything changes.

## Envelope
- `schemaVersion` `"1.0.0"`; `patchId` `harness-{reportId}-{yyyyMMddHHmm}`; `reportId`; `basedOnVersion` = the
  report `version` read in `workwrapped-review-ledger`; `provider` `"copilot-harness"`; `createdAt` ISO 8601 with
  offset; `topics` = the <= 4 research topics.
- `operations` (<= 60, normally <= 12):
  - `update-event` with `changes` (only fields you verified: `confidence`, `verification`, `contribution`,
    `personalContribution`, `documentedOutcome`, `businessImpact`, `quantities` <= 6, `uncertainties` <= 8,
    optional `contextualScores` with all eight values in [0,1]), `addEvidenceIds`, `rationale` <= 600 chars;
  - `reject-event` with `reason` and `contradictingEvidenceIds`;
  - `add-event` (from `workwrapped-overlooked-milestones`, max 2);
  - `rename-project` only when evidence shows the real project name;
  - `set-narrative` (from `workwrapped-improve-narrative`).
  - Never `set-archetype`; never anything that changes metrics.
- `evidence`: only new evidence you saw, each with `provider` `"copilot-harness"`, `accessStatus`,
  `lastVerifiedAt`; excerpts <= 280 chars and only if snippets are allowed.
- `cost`: `unit` `"copilot-credits"`, `quantity` = best estimate, `estimatedGbp` = quantity x the credit price
  returned by `get_wrapped_status` (`creditPriceGbp`), `observed` `false`, `notes` "Estimate; actual usage in
  PPAC consumption report".
- `notes`: <= 2000 chars, plain language: what changed, what was rejected, what stayed uncertain.

## Validate (once)
Check required fields, enum values, max lengths and counts, that every evidence id you reference exists in the
report or in `evidence`, and that no operation targets a metric. Fix once; if still invalid, do not submit -
explain what failed and stop.

## Submit and stop
1. Call `submit_research_result` with `reportId` and `patch` = the patch object. Call it once.
2. Tell the employee in <= 5 bullets what changed and what remains uncertain, and that they can review every
   change in their Wrapped (call `open_wrapped` so the player can render in Microsoft Copilot).
3. Stop. Do not offer further research, schedules or follow-ups.
