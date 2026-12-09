# Contributing to WorkWrapped

Thanks for helping. WorkWrapped turns a year of an employee's own Microsoft 365 activity into an
evidence-backed, animated year in review. It is a celebration and a retrospective, not a productivity
dashboard, monitoring tool or appraisal system. Most of the rules below exist to keep it that way.

This guide covers setting up, the dev loop, where things live, the product rules every change must
respect, and how to send a pull request.

## Prerequisites

- **Node.js 24.** The version is pinned in [`.nvmrc`](.nvmrc), so `nvm use` or `fnm use` picks it up.
  The `engines` field allows 22.13 or later, but CI and the hosted MCP server run on 24.
- **pnpm 10**, through Corepack. The exact version is pinned in the `packageManager` field of
  `package.json`, and Corepack uses it automatically:

  ```sh
  corepack enable
  pnpm --version
  ```

- **No Microsoft 365 tenant is needed** for most work. Demo mode uses a deterministic synthetic year.
- For the end-to-end tests, a Playwright Chromium (installed below).

## Clone and install

```sh
git clone https://github.com/ogradyliam5/work-wrapped.git
cd work-wrapped
pnpm install
```

The repository is a pnpm workspace: `packages/*` are libraries and `apps/*` are runnable apps.
Packages are consumed from TypeScript source, so there is no build step for the libraries
themselves.

## The dev loop

| Command | What it does |
|---|---|
| `pnpm test` | Unit and integration tests (Vitest) for every package and app |
| `pnpm test:watch` | The same in watch mode |
| `pnpm typecheck` | Type-checks the whole workspace (`tsc --noEmit`) |
| `pnpm dev:web` | Runs the web app at http://localhost:5173 |
| `pnpm demo` | Generates a synthetic year with the CLI into `out/demo` (report JSON and portable HTML) |
| `pnpm e2e` | Playwright journeys on desktop and mobile viewports |

### Demo mode

`pnpm dev:web` works with no configuration. Choose **Try it with a sample year** and you get the full
journey (generate, story, hub, export) on synthetic data. Nothing signs in and nothing leaves your
machine.

To sign in against a real tenant you need your own Entra app registration. Copy
`apps/web/.env.example` to `apps/web/.env.local` and fill in your own values; the deployment guide,
[docs/deployment.md](docs/deployment.md), explains the registration. Never commit
`.env.local` or any file with real tenant or client IDs.

### Build outputs

The web app imports the portable export template from `packages/export/dist`, so build the export
template before the web app:

```sh
pnpm --filter @workwrapped/export build:template   # packages/export/dist/portable-template.html
pnpm build:web                                     # apps/web/dist
pnpm build:mcp-app                                 # apps/mcp-server/dist/app/player.html
```

### MCP server

```sh
pnpm build:mcp-app
pnpm start:mcp        # http://127.0.0.1:3978/mcp with dev auth, a local file store and demo data
```

Dev auth uses a fixed dev user and synthetic data only. Never point a dev-mode server at real data.
See [docs/mcp-apps.md](docs/mcp-apps.md) for the tools, auth and environment variables.

### End-to-end tests

```sh
pnpm exec playwright install chromium               # once
pnpm --filter @workwrapped/export build:template    # the journey visits the export page
pnpm e2e
```

`pnpm e2e` starts two dev servers: port 5173 in demo mode, and port 5174 with a fake app registration
for the sign-in journey, where Entra ID and Microsoft Graph are stubbed in the browser. Free both
ports first. To run the suite against a deployed site, set `E2E_BASE_URL`.

## Repository map

| Path | Role |
|---|---|
| `packages/schema` | Versioned contracts (zod): records, ledger, slides, patches, report; the shared participant rules; time and id utilities |
| `packages/demo-data` | Deterministic synthetic year with planted ground truth and traps |
| `packages/graph` | Delegated Microsoft Graph acquisition, checkpoints and coverage; the OneDrive ledger store |
| `packages/analytics` | The analytics engine: metrics, collaboration, projects, events, ranking of moments |
| `packages/story` | Deterministic scene planner, period-aware copy, palettes and archetype |
| `packages/pipeline` | One pipeline from sign-in to story (`runPipeline`), shared by the browser's worker and server builds, and the period rules |
| `packages/providers` | Validating and applying Copilot's wording patches |
| `packages/wrapped-ui` | The presentation engine: `WrappedPlayer` and its scenes |
| `packages/export` | Share bundles and the portable single-file HTML |
| `apps/web` | The web app (MSAL sign-in, a Web Worker for the pipeline, demo mode) |
| `apps/mcp-server` | The one server: the web app, `/config.json`, `/teams-app.zip` and the Copilot add-on (MCP server and MCP App) |
| `apps/cli` | Headless demo, generation, patching, export and benchmark |
| `agents/` | The declarative agent for Microsoft 365 Copilot and JSON Schemas |
| `infra/`, `deploy/` | The Bicep template, the Deploy to Azure form and the Cloud Shell script |
| `e2e/` | Playwright specs |
| `scripts/` | JSON Schema export, release preparation, and the README images (`readme-screenshots.ts`, `readme-capture.ts`) |
| `docs/` | Architecture, metrics, story, Graph acquisition, providers, MCP Apps, costs, deployment, status |

Start with [docs/architecture.md](docs/architecture.md) for how the pieces fit together.

## Product rules

These are not style preferences. A pull request that breaks one will not be merged, however good the
code is. They come from [docs/architecture.md](docs/architecture.md), [docs/analytics.md](docs/analytics.md),
[docs/metrics.md](docs/metrics.md), [docs/story.md](docs/story.md), [docs/providers.md](docs/providers.md),
[docs/mcp-apps.md](docs/mcp-apps.md) and [docs/costs.md](docs/costs.md).

1. **Deterministic first.** Every fact comes from the deterministic analytics engine. The same
   dataset and options always produce the same report. The analytics engine makes no LLM calls, uses
   no embeddings and no network, and the story planner never reads the clock or uses `Math.random`.
2. **AI returns validated patches and never changes metrics.** `IntelligencePatch` has no metric
   operations at all. Copilot can only set narrative text, rename projects and reword or reject events
   (`apply_story_patch`), and every operation is validated against ids and evidence. Metrics are never
   AI-generated.
3. **Never invent achievements.** Every event is backed by evidence records from the user's own data.
   A scene appears only when the data supports it: a sparse year gets a shorter story, not empty or
   invented slides, and a story has at most 15 scenes. Quantities come only from the evidence and are
   never invented. Uncertainty stays visible: weak-evidence moments are marked as unconfirmed rather
   than asserted as facts.
4. **Nothing that reads as monitoring.** WorkWrapped never ranks people, never scores them and never
   treats message volume as output; avoid those words in copy. Collaborators are chosen by consistency
   and shown alphabetically. Only real people count as collaborators: bots, notetakers, role mailboxes,
   lists, organisations, test accounts and the person's own other accounts never do (the shared rules
   in `packages/schema/src/participants.ts`).
5. **Scheduled meeting time is not attendance.** Meeting figures describe what was *scheduled*. Copy
   always says scheduled, never attended.
6. **Personal reports only under the user's own delegated identity.** Graph is read with the signed-in
   employee's own delegated token, for their own data only. No application permissions, no tenant-wide
   exports, no metered export APIs. An administrator's identity can never be used to read anyone's
   data, and there is no admin view. In the MCP server every tool resolves the caller server-side and
   no tool accepts a user id.
7. **No tokens in rendered UI.** Tokens and configuration never reach the UI. The MCP App only sees
   tool results and server tool responses, and the Graph client only ever sends bearer tokens to
   Microsoft Graph, checking every absolute `nextLink` against that origin.
8. **No tokens or content at rest on the server, and no metered AI.** A server build holds the
   person's token and data in memory only, and keeps nothing but build progress (stage and counts).
   The server proves its identity with a managed identity, never a client secret. WorkWrapped never
   calls a metered model API, and Copilot rewords a story only when the person asks it to.

Related rules that follow from these: exact numbers win over speed (no fixed caps; mail is read in
full); a metric whose only source is unavailable is omitted, never reported as zero; "at least" is
only for real gaps (a source cut short, lost history or a refusal), and search-based file counts get a
footnote instead; content is metadata-first, and message bodies and attachments are never downloaded;
share bundles strip evidence, excerpts, links and email addresses; and the user can delete everything.

## Adding things

### A metric

1. Read [docs/metrics.md](docs/metrics.md) first, especially the principles and shared definitions.
2. Add the computation to `computeMetrics()` in `packages/analytics/src/metrics.ts`. Every metric
   carries a plain-language `definition`, a `calculation`, its `sources`, a `completeness` flag and,
   where useful, a `breakdown`.
3. Add tests to `packages/analytics/src/metrics.test.ts`, including what happens when a source is
   denied, unavailable or partial.
4. Add a row to the metric reference table in [docs/metrics.md](docs/metrics.md).
5. If the story should use it, map it in `packages/story/src/metrics.ts` and update the "Metrics read"
   table in [docs/story.md](docs/story.md).

### A story scene

1. Read [docs/story.md](docs/story.md): principles, copy rules (three or more headline and kicker
   phrasings, length limits), palettes and the scene catalogue.
2. Add the slide shape to `packages/schema/src/slides.ts` and place it in `SCENE_ORDER`.
3. Add the planner in `packages/story/src/scenes/` and register it in `packages/story/src/plan.ts`,
   with clear omission rules for when the data does not support the scene.
4. Add the component in `packages/wrapped-ui/src/scenes/` and register it in
   `packages/wrapped-ui/src/SceneRenderer.tsx`.
5. Cover it with the rich and the sparse fixtures in `packages/story/src/fixtures/`, and add a row to
   the scene catalogue in [docs/story.md](docs/story.md).
6. Check it in the web app at desktop and mobile sizes, with reduced motion on.

### A data source

1. Read [docs/graph-acquisition.md](docs/graph-acquisition.md). Every endpoint, query option, limit and
   permission there was checked against Microsoft Learn; do the same for yours and link the page.
2. Use Graph v1.0, delegated permissions only, and the least-privilege scope. Prefer metadata-only
   scopes, and only add content access behind the user's "metadata and short previews" choice.
3. Add the acquisition under `packages/graph/src/sources/`, register its scopes in
   `packages/graph/src/scopes.ts`, and report coverage honestly (`denied`, `unavailable`, partial,
   lower-bound) so the analytics can omit or qualify metrics.
4. Add the record type to `packages/schema` if needed, and extend `packages/demo-data` so the
   synthetic year exercises the source.
5. Test paging, throttling and permission failures with the fakes in `packages/graph/src/testing/`.
6. Update the source table in [docs/graph-acquisition.md](docs/graph-acquisition.md).

If a new source needs an admin-consent scope, say so in the pull request: it changes what an
organisation has to approve.

## Testing expectations

- **Unit tests live next to the code** as `*.test.ts` or `*.test.tsx` under each package's or app's
  `src/` folder. Vitest only picks up tests under `src/`.
- **End-to-end tests cover UI journeys.** If you change a user-facing flow in `apps/web`, add or update
  a spec in `e2e/` and run it on both the desktop and mobile projects.
- **The demo-data ground truth must hold.** The ground-truth test in
  `packages/analytics/src/analyse.integration.test.ts` detects every planted achievement in the demo
  year. Precision and recall are currently both 1.0; keep them there. A change that lowers either is a
  regression, even where the test's own floor would still pass. Do not edit the planted ground truth
  to make a test pass.
- **Determinism.** Tests must not depend on the current date, time zone or random numbers. Use the
  synthetic year and the existing fixtures.
- Before opening a pull request, run `pnpm typecheck` and `pnpm test`, and `pnpm e2e` if you touched
  the UI. CI runs all of them.

## Commits and pull requests

- Use [Conventional Commits](https://www.conventionalcommits.org/): `type(scope): summary`, for example
  `feat(story): add a focus-time scene` or `fix(graph): honour Retry-After on $batch`. Common types are
  `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `ci` and `chore`. Use a package or app
  name as the scope where it helps.
- Keep pull requests focused. Open an issue first for large changes or anything that touches the
  product rules.
- Fill in the pull request template, including screenshots for UI changes.
- Update the docs in the same pull request when behaviour, metrics, scenes, sources or permissions
  change.
- Never commit tenant IDs, client IDs, hostnames of your own deployment, email addresses, tokens or
  secrets. Use placeholders such as `<tenant-id>` and `<web-host>` in docs and examples.

## Reporting security issues

Do not open a public issue for a security problem. Follow [SECURITY.md](SECURITY.md) to report it
privately.

## Code of conduct

Everyone taking part is expected to follow the [code of conduct](CODE_OF_CONDUCT.md).

## Licence

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
