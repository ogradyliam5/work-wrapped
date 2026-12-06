# Intelligence providers (`@workwrapped/providers`)

The deterministic analytics engine owns the report. AI providers may only return an `IntelligencePatch` (`packages/schema/src/patch.ts`). Every patch is **validated against the schema and against the current report**, then applied immutably. Metrics are not patchable.

## Contract

```ts
interface IntelligenceProvider {
  id: ProviderId; tier: "included" | "premium";
  estimateCost(report): { gbp: number; credits?: number; notes: string };
  enrich(report, ctx: { signal?; budgetGbp: number; now?: () => Date }): Promise<IntelligencePatch>;
}
validatePatch(report, patch: unknown, { allowRebase? }) -> { ok: true; patch; warnings } | { ok: false; errors }
applyPatch(report, patch, { replan?, allowRebase?, now? }) -> WrappedReport     // re-validates; throws PatchValidationError
new ProviderRegistry({ runtime: "licence-only" | "premium-enabled", targetBudgetGbp = 3, hardCeilingGbp = 5 })
  .register(p).check(id, report, opts) / .run(id, report, { force?, budgetGbp?, signal?, runId? }) -> { patch, cost, estimate }
buildCoworkHandoff(report) / buildHarnessRequest(report) -> { fileName, ledgerJson, instructions }
importHandoffResult(report, json, { allowRebase?, replan?, expectedProvider? }) -> { ok, report, patch, warnings } | { ok: false, errors }
```

## Validation rules (`validatePatch`)

1. The patch must parse as a zod `IntelligencePatch`. Unknown ops and unknown `changes` keys are rejected; `EventChanges` is strict.
2. `reportId` equals the report's.
3. `basedOnVersion === report.version`, unless `allowRebase` is set. Even with rebase, a version ahead of the report is never accepted.
4. A `patchId` that has already been applied is rejected.
5. Every event id (`update-event`, `reject-event`) and project id (`rename-project`, `project-story` refId, `changes.projectId`, `add-event.projectId`) must exist.
6. Every cited evidence id must exist in `report.evidence` or `patch.evidence`.
7. Patch evidence ids must be unique. If one reuses an existing id, its content must be identical.
8. `add-event`:
   - `event.provider` must equal `patch.provider`;
   - the event id must be new.
9. Premium providers (`cowork`, `copilot-harness`):
   - at most 8 `update-event` + `add-event` operations;
   - at most 4 topics.
10. Setting confidence `confirmed` or verification `verified` requires at least one supporting evidence id. For `update-event`, that means `addEvidenceIds` must not be empty.
11. An event may not be both updated and rejected in the same patch.
12. URLs in any free text that are not evidence links are **stripped** and replaced with `[link removed]`. Each one produces a warning; the patch is still accepted.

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
  - `costs` gets the patch cost (de-duplicated by id);
  - `providersApplied` gets the provider;
  - `updatedAt` is set;
  - `slides` is rebuilt as `replan(next)` when `replan` is given (e.g. the story planner).

## Registry policy

- **Licence-only runtime (the default):** premium providers are never invoked (`ProviderPolicyError("licence-only")`).
- **One premium provider per report:** a second premium provider is refused unless `force` is passed. Earlier use is detected from `report.providersApplied`, `report.costs` and pending runs recorded by the registry.
- **Budget:** the budget is `min(budgetGbp ?? £3, £5 hard ceiling)`, minus spend already recorded on the report. A run is refused when the estimate exceeds what remains, even with `force`.
- **Cost recording:** every run records a `CostRecord` (`observed: false` unless the provider measured it) and attaches it to `patch.cost`.

## Providers

| Provider | Tier | What it does |
|---|---|---|
| `CopilotChatApiProvider` | included | Reviews existing candidate events in small batches: per month (default) or per project, 6 events per turn, at most 36 events, never the raw year. Asks for strict `{ "operations": [...] }` JSON, with web grounding turned off. Malformed JSON gets **one retry**; after that the batch is dropped with a note. The details are below. |
| `CopilotRetrievalApiProvider` | included | Targets research candidates (up to 6; OneDrive and SharePoint). The details are below. |
| `MockPremiumProvider` | premium (simulated) | Deterministic and offline. Notes, rationales, uncertainties and the cost record all say **SIMULATED**. It never raises confidence above `likely` and never cites new evidence. Used for tests and demos. |

**What `CopilotChatApiProvider` keeps.** Only operations that are grounded in the batch survive:
- only `update-event` and `reject-event`;
- the event must be in the batch;
- each operation must cite at least one of **that event's supplied** evidence ids;
- the only fields it may change are title, description, contribution, personalContribution, documentedOutcome, businessImpact, quantities, confidence and uncertainties;
- each quantity must appear literally in the evidence;
- `confirmed` is downgraded to `likely`.

**How `CopilotRetrievalApiProvider` builds evidence.**
- It sends one query sentence per candidate (title + project), scoped by a KQL `LastModifiedTime` window of ±30 days.
- A hit counts only if:
  - its `relevanceScore` is at least 0.35, and
  - it shares at least one significant term with the candidate.
- Each surviving hit becomes a `files` Evidence item with a ≤ 280-character extract. An existing evidence link is reused.
- It emits `update-event` with `verification: corroborated` (when currently unverified), confidence raised one step (never above `likely`), and `addEvidenceIds`.

The Cowork and Copilot-harness handoff produces a private research pack containing:
- up to 8 candidates with weak confidence, ordered by importance (hidden and rejected events excluded);
- only their evidence;
- the project names;
- the period, the report id and version;
- a summary of the patch contract, plus a skeleton patch.

`importHandoffResult` validates the returned patch, then applies it.

## Copilot API verification notes (Microsoft Learn, December 2026)

**Microsoft 365 Copilot Chat API** ([overview](https://learn.microsoft.com/microsoft-365/copilot/extensibility/api/ai-services/chat/overview), [create conversation](https://learn.microsoft.com/microsoft-365/copilot/extensibility/api/ai-services/chat/copilotroot-post-conversations), [chat](https://learn.microsoft.com/microsoft-365/copilot/extensibility/api/ai-services/chat/copilotconversation-chat))

- **Endpoints:** `POST https://graph.microsoft.com/beta/copilot/conversations` with `{}` returns 201 with `{ id }`. Then `POST …/conversations/{id}/chat` with `{ message: { text }, additionalContext: [{ text }], locationHint: { timeZone } (required), contextualResources: { webContext: { isWebEnabled: false } } }`. Synchronous; the reply is `messages[]`, and the last one is Copilot's answer.
- **Status:** **beta / preview**, not supported for production use.
- **Licence:** a Microsoft 365 Copilot add-on licence, at no extra cost. Users without the licence are not supported.
- **Delegated permissions:** **all** of Sites.Read.All, Mail.Read, People.Read.All, OnlineMeetingTranscript.Read.All, Chat.Read, ChannelMessage.Read.All, ExternalItem.Read.All. Application permissions are not supported.
- **Limits:**
  - web grounding is on by default and must be turned off on every turn;
  - no long-running tasks (gateway timeouts);
  - text-only responses.
- **Alternative endpoint:** the **Work IQ REST** API, enabled with `endpoint: "work-iq"` ([Work IQ chat](https://learn.microsoft.com/microsoft-365/copilot/extensibility/work-iq/rest/copilotconversation-chat), [permissions](https://learn.microsoft.com/microsoft-365/copilot/extensibility/work-iq/permissions)):
  - URLs: `https://workiq.svc.cloud.microsoft/rest/conversations[/{id}/chat]`;
  - permission: delegated `WorkIQAgent.Ask`, requested as scope `api://workiq.svc.cloud.microsoft/WorkIQAgent.Ask`; admin consent required;
  - billing: usage-based in Copilot Credits, independent of the Copilot licence;
  - GA status of the non-beta `/rest` path is **UNVERIFIED**.

**Microsoft 365 Copilot Retrieval API** ([overview](https://learn.microsoft.com/microsoft-365/copilot/extensibility/api/ai-services/retrieval/overview), [retrieval](https://learn.microsoft.com/microsoft-365/copilot/extensibility/api/ai-services/retrieval/copilotroot-retrieval), [retrievalHit](https://learn.microsoft.com/microsoft-365/copilot/extensibility/api/ai-services/retrieval/resources/retrievalhit))

- **Endpoint:** `POST https://graph.microsoft.com/v1.0/copilot/retrieval` (v1.0; beta adds `includeThumbnails`).
- **Request body:**
  - `queryString`: at most 1,500 characters, a single sentence.
  - `dataSource`: `sharePoint`, `oneDriveBusiness` or `externalItem`, one per request.
  - `filterExpression`: KQL over `Author`, `FileExtension`, `Filename`, `FileType`, `LastModifiedTime`, `ModifiedBy`, `Path`, `SiteID` and `Title`. **Invalid KQL silently runs unscoped.**
  - `resourceMetadata`
  - `maximumNumberOfResults`: 1–25.
- **Response:** `retrievalHits[{ webUrl, extracts[{ text, relevanceScore }], resourceType, resourceMetadata, sensitivityLabel }]`.
- **Permissions:** delegated Files.Read.All + Sites.Read.All for SharePoint and OneDrive (ExternalItem.Read.All for connectors).
- **Limits:**
  - 200 requests per user per hour;
  - `$batch` of up to 20 is supported (not used here).
- **Licence:** included with Microsoft 365 Copilot. Otherwise pay-as-you-go (preview; excludes OneDrive).
- **UNVERIFIED:** the exact KQL comparison form for `LastModifiedTime` in Retrieval. `>=`/`<=` follows the KQL reference, but Learn's example was not readable in full.

## Known gaps

- **Chat API is preview-only.** It is `/beta`; production use is unsupported by Microsoft.
- **Chat API permissions are broad.** It needs seven high-privilege delegated permissions, including ChannelMessage.Read.All with admin consent. Deploy it only where those are already granted.
- **Cost estimates are placeholders.** Pricing in GBP is not published per request: `estimatedGbpPerRequest` defaults to 0 (licence-included), and costs are recorded with `observed: false`.
- **Retrieval evidence dates are approximate.** `occurredAt` is anchored to the event date because the file's modification time is not requested.
