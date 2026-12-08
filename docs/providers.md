# Copilot's wording, as validated patches (`@workwrapped/providers`)

The analytics engine owns the report. AI may only *propose* changes, as an `IntelligencePatch`
(`packages/schema/src/patch.ts`). Every patch is **validated against the schema and against the current
report**, then applied immutably. Metrics are not patchable.

In 1.0 there is one way in: the Copilot add-on's `apply_story_patch` tool, which Microsoft 365 Copilot
calls when the person asks it to reword their story. Nothing else proposes patches; nothing calls a
model on WorkWrapped's side.

## API

```ts
validatePatch(report, patch: unknown, { allowRebase? }) -> { ok: true; patch; warnings } | { ok: false; errors }
applyPatch(report, patch, { replan?, allowRebase?, now? }) -> WrappedReport     // re-validates; throws PatchValidationError
```

## `apply_story_patch`

The MCP tool builds a patch from Copilot's operations and passes it through both functions:

- **Operations allowed:** `set-narrative` (intro, year summary, a project story, looking ahead),
  `rename-project`, `update-event` and `reject-event`. `add-event` is refused: Copilot can't add a
  highlight.
- **Wording only.** An `update-event` may change `title`, `description`, `personalContribution`,
  `documentedOutcome` and `businessImpact`. Dates, scores, quantities and confidence are refused.
- **Provider and version.** The patch is `copilot-orchestrator`, based on the report's current version.
- **On success** the report is re-planned with `@workwrapped/story`, saved to the person's OneDrive as a
  new version, and the player is shown again. A rejected patch changes nothing and returns the reasons.
- It runs only when the person asks for it (the server's instructions to Copilot say so), and the slides
  then carry `included-ai` provenance, so the story marks what Copilot wrote.

## Validation rules (`validatePatch`)

1. The patch must parse as a zod `IntelligencePatch`. Unknown ops and unknown `changes` keys are rejected; `EventChanges` is strict.
2. `reportId` equals the report's.
3. `basedOnVersion === report.version`, unless `allowRebase` is set. Even with rebase, a version ahead of the report is never accepted.
4. A `patchId` that has already been applied is rejected.
5. Every event id (`update-event`, `reject-event`) and project id (`rename-project`, `project-story` refId, `changes.projectId`, `add-event.projectId`) must exist.
6. Every cited evidence id must exist in `report.evidence` or `patch.evidence`.
7. Patch evidence ids must be unique. If one reuses an existing id, its content must be identical.
8. `add-event` (accepted by the library, refused by `apply_story_patch`):
   - `event.provider` must equal `patch.provider`;
   - the event id must be new.
9. Setting confidence `confirmed` or verification `verified` requires at least one supporting evidence id. For `update-event`, that means `addEvidenceIds` must not be empty.
10. An event may not be both updated and rejected in the same patch.
11. URLs in any free text that are not evidence links are **stripped** and replaced with `[link removed]`. Each one produces a warning; the patch is still accepted.

## Application rules (`applyPatch`)

- Pure: the input report is never mutated; it is `structuredClone`d.
- New evidence is merged.
- Changed or added events get `provider = patch.provider` and `provenance = PROVIDER_PROVENANCE[provider]`.
- `importance = contextualScores.total ?? scores.total`.
- `month` is recomputed in the report's zone when the date changes.
- `add-event` without scores is scored deterministically: 0.25·milestone + 0.2·contribution + 0.2·corroboration(sources/3) + 0.15·projectRelevance + 0.1·quantitative + 0.1·uniqueness(0.5). See `scoreAddedEvent`.
- `reject-event` sets verification to `rejected`. It sets confidence to `contradicted` when contradicting evidence is cited.
- Bookkeeping:
  - `version + 1`;
  - `appliedPatchIds` gets the patch id;
  - `providersApplied` gets the provider;
  - `updatedAt` is set;
  - `slides` is rebuilt as `replan(next)` when `replan` is given (e.g. the story planner).

## What was removed in 1.0

Premium research (a Cowork skill and a Copilot Studio agent), the provider registry and its budgets,
and the Copilot Chat API and Retrieval API adapters. They added setup steps and cost without changing
what the story shows. Some of their types remain in `packages/providers/src/types.ts` and the schema's
`ProviderId`, so older saved reports still parse.
