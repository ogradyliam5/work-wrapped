# WorkWrapped architecture

> Your work. Your impact. Your year.

WorkWrapped is deterministic-first and provider-agnostic. A conventional analytics engine produces a
structured **annual intelligence ledger** (`WrappedReport`). Optional intelligence providers may only
*propose* changes as validated **intelligence patches**. One presentation engine renders the same
story for every version, so the no-AI version looks exactly as good as the premium one.

```
                 ┌────────────────────── employee's browser (delegated identity) ──────────────────────┐
 Microsoft 365   │                                                                                       │
 (Graph v1.0) ──►│ @workwrapped/graph ──► Dataset ──► @workwrapped/analytics ──► WrappedReport (ledger) │
  mail, calendar │  pagination, $batch,     (transient,    metrics · collaboration graph · projects      │
  chats, files,  │  Retry-After, resume,    discarded)     (TF-IDF + agglomerative) · events (rules +     │
  tasks          │  coverage                               assertion detection) · ranking · themes       │
                 │                                                     │                                 │
                 │                                   @workwrapped/story│ planSlides (deterministic copy, │
                 │                                                     ▼ palettes, scene omission)       │
                 │      @workwrapped/wrapped-ui ◄──── slides ◄── WrappedReport ──► IndexedDB (private)   │
                 │      (WrappedPlayer)                               │            └► OneDrive/WorkWrapped│
                 └────────────────────────────────────────────────────┼──────────────────────────────────┘
                                                                      │ IntelligencePatch (validated)
           ┌──────────────────────────────┬───────────────────────────┼─────────────────────────────┐
           │ Version A (licence-included) │ Version B1 (premium)      │ Version B2 (premium)        │
           │ Copilot Chat API, Retrieval  │ Cowork skill              │ Copilot Studio "WorkWrapped │
           │ API, WorkWrapped agent       │ workwrapped-research      │ Premium" (Copilot harness)  │
           └──────────────────────────────┴───────────────────────────┴─────────────────────────────┘

 Microsoft 365 Copilot / Teams                                     WorkWrapped MCP server (Streamable HTTP)
 ┌──────────────────────────────┐   MCP tools (OAuth, OBO)         ┌─────────────────────────────────────┐
 │ WorkWrapped agent (standard  │ ───────────────────────────────► │ get_wrapped_status / report / scene │
 │ harness): topics, flows,     │ ◄─────── MCP App (ui://…) ────── │ open_wrapped → MCP App UI resource  │
 │ Adaptive Cards, invitations  │                                  │ review / preferences / export / del │
 └──────────────────────────────┘                                  └──────────────┬──────────────────────┘
                                                                                  │ reads the ledger from
                                                                                  ▼ the caller's OneDrive
```

## Packages

| Package | Role | Runs in |
|---|---|---|
| `@workwrapped/schema` | Versioned contracts (zod): records, ledger entities, slides, patches, report; shared utils (DST-safe time, stable ids) | everywhere |
| `@workwrapped/demo-data` | Deterministic synthetic year with planted ground truth and traps | everywhere |
| `@workwrapped/graph` | Delegated Graph acquisition, checkpoints, coverage; `OneDriveLedgerStore` | browser, Node |
| `@workwrapped/analytics` | Version 0 engine: metrics, collaboration, projects, events, ranking | browser, Node |
| `@workwrapped/story` | Deterministic scene planner, copy templates, palettes, archetype | browser, Node |
| `@workwrapped/providers` | Patch validation/application, provider registry & budgets, Copilot API adapters, Cowork/harness handoff | browser, Node |
| `@workwrapped/wrapped-ui` | The presentation engine (`WrappedPlayer`, 23 scenes) | browser, MCP App iframe |
| `@workwrapped/export` | Share bundles and portable single-file HTML | browser, Node |
| `apps/web` | Standalone authenticated SPA (static hosting) | browser |
| `apps/mcp-server` | MCP server + MCP App UI resource | Node |
| `apps/cli` | Headless demo, generation, patching, export, benchmark | Node |
| `agents/` | Copilot Studio agents, Cowork skill, Teams cards, flows, declarative agent, JSON Schemas | Microsoft 365 |

## Key decisions

1. **Generation runs in the employee's browser.** Acquisition and analytics are isomorphic TypeScript,
   so the standalone app reads Graph with the employee's own delegated token and analyses locally. No
   WorkWrapped server ever receives mailbox, chat or calendar content; there's no compute to pay for;
   and a campaign administrator's identity can never be used to read anyone's data.
2. **The ledger lives with the user.** IndexedDB on the device, plus an optional copy in the user's
   own OneDrive (`/WorkWrapped/{reportId}.json`, Files.ReadWrite). It is private, deletable, inside the
   tenant boundary and covered by existing licences. The MCP server reads it on behalf of the caller
   (OBO), so the Copilot experience needs no separate database.
3. **Metrics are never AI-generated.** `IntelligencePatch` has no metric operations at all; providers
   can only update/add/reject events, rename projects and set narrative text, each validated against
   ids, evidence and provider authority (premium: ≤ 8 event ops in ≤ 4 topics).
4. **Confidence is separate from importance.** High-importance, weak-evidence events become research
   candidates rather than asserted facts; the UI marks unconfirmed moments.
5. **One premium provider per Wrapped**, explicit cost disclosure, budget ceiling enforced in the
   provider registry; licence-only runtime cannot invoke premium providers.
6. **Same presentation engine everywhere**: web app, MCP App (Microsoft 365 Copilot), portable HTML.
7. **Optional Azure is modular.** Nothing requires PostgreSQL, Service Bus, Azure OpenAI, AI Search or
   vector stores. The only hosted pieces are a static site and a small MCP server.

## Data minimisation

- Metadata-first. `bodyPreview` (Graph's ≤255-character preview) only with the user's
  "metadata and short previews" choice; bodies and attachments are never downloaded.
- Raw `Dataset` is transient and discarded after analysis; the ledger keeps evidence references
  (ids, deep links, ≤280-char excerpts).
- Share bundles strip evidence, excerpts, links and email addresses.
- Delete removes every version locally and the OneDrive copy.

See also: [metrics](metrics.md), [analytics](analytics.md), [story](story.md),
[graph acquisition](graph-acquisition.md), [providers](providers.md), [MCP Apps](mcp-apps.md),
[capability matrix](capability-matrix.md), [costs](costs.md), [deploying to your tenant](deployment.md),
[platform assets](platform-deployment.md).
