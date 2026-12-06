# WorkWrapped cost model

Rates researched 2026-12-06 (sources in `docs/capability-matrix.md`). **Observed cost: not yet measured** for
every row - nothing has been deployed. Replace estimates with measurements from the PPAC consumption report,
Microsoft 365 admin center Cost Management and Cowork `/cost`, and record them as `CostRecord`s
(`observed: true` only for platform-reported figures).

## Unit prices

| Item | Price | Source |
|---|---|---|
| Copilot Credit, pay-as-you-go | **USD 0.01** per credit (billed via Azure; local-currency conversion per Microsoft price list) | [PAYG meters](https://learn.microsoft.com/power-platform/admin/pay-as-you-go-meters) |
| Copilot Credit capacity pack | **USD 200 / month for 25,000 credits** (USD 0.008/credit); no roll-over; P3 pre-purchase "up to 20 %" saving | [pricing](https://www.microsoft.com/en-us/microsoft-365-copilot/pricing/copilot-studio) |
| Planning conversion | **GBP 0.008 per credit** (assumes ~GBP 0.79/USD plus margin; **unverified** - confirm against the tenant's billing currency) | assumption |
| Retrieval API PAYG (unlicensed users only) | USD 0.10 per call, SharePoint/connectors only | [paygo-retrieval](https://learn.microsoft.com/microsoft-365/copilot/extensibility/api/ai-services/retrieval/paygo-retrieval) |

Standard-harness feature rates (credits): classic answer 1, generative answer 2, agent action 5, tenant graph
grounding 10, agent flow actions 13 per 100, AI tools basic 1 / standard 15 per 10 responses, premium 10 per
1,000 tokens, content processing 8 per page - all **"No charge"** for Microsoft 365 Copilot-licensed,
authenticated users in Copilot Chat, Teams or SharePoint (fair use)
([billing rates](https://learn.microsoft.com/microsoft-copilot-studio/requirements-messages-management)).
Microsoft Copilot harness: tokens + tools + harness, **no public per-token table** (Learn gives light/medium/heavy
ranges only) - all usage billed regardless of licence.

With GBP 0.008/credit: **GBP 1 ~ 125 credits, GBP 3 ~ 375 credits, GBP 5 ~ 625 credits.**

## Per version

| Version | What runs | Billable meters | Expected incremental cost per employee generation | Observed |
|---|---|---|---|---|
| **V0 Analytics** | Web app in the browser: Graph acquisition (delegated) + deterministic analytics; ledger saved to OneDrive | None (Graph calls have no per-call charge; static hosting and the MCP server are infrastructure costs, not per-generation AI cost) | **GBP 0** | not yet measured |
| **A Standard** (licence-only) | V0 + Copilot Chat API (beta) and Retrieval API from the browser; WorkWrapped standard-harness agent in Teams / Microsoft 365 Copilot; agent flow for preferences; declarative agent with MCP App player; campaign flows on standard connectors | All non-billed for licensed users in Microsoft 365 channels; Chat/Retrieval APIs included with the licence; flows use M365-included standard connectors | **GBP 0** for licensed users | not yet measured |
| A - if misused | Unlicensed user, web/custom channel, deep reasoning, prompts inside agent flows, autonomous triggers, Work IQ API | Credits at the rates above, e.g. a 10-turn conversation with one tool call and one generative answer per turn ~ 70 credits ~ **GBP 0.56** | Prevented by design (see controls) | not yet measured |
| **B1 Cowork** (premium) | `workwrapped-research` skill: <= 8 candidates, <= 4 topics, <= 20 Enterprise Search calls, no Deep Research / browser / computer use | Copilot Credits for model responses and tool/skill calls (Cowork is not included in Copilot Business) | Target **GBP 1-3 (125-375 credits)**, ceiling **GBP 5 (625 credits)** | not yet measured |
| **B2 Copilot harness** (premium) | WorkWrapped Premium agent: 7 skills, read-only Work IQ, smallest adequate GPT model | Tokens, tools (Work IQ) and harness - **all** usage incl. authoring, preview and evaluation | Target **GBP 1-3**, ceiling **GBP 5** per run; plus a one-off build/test budget (suggest 5,000 credits ~ GBP 40) | not yet measured |

Never both B1 and B2 for the same report: the premium ceiling is therefore GBP 5 per report, not GBP 10.

## How spend is bounded

**1. Single-premium rule (three layers).** The standard agent's *Request premium research* topic offers exactly
one provider and requires explicit confirmation after showing the estimate and ceiling; the MCP server rejects a
second premium request when `providersApplied` already contains `cowork` or `copilot-harness` or a premium run is
pending; the web app hides the second option. Nothing premium is ever triggered automatically, on a schedule or by
a flow.

**2. Provider budget checks.** `generate_wrapped` (premium modes) writes `budget.maxCredits` (default 380) and
`creditPriceGbp` into the Cowork handoff / harness context; the skills stop researching when they would exceed it,
cap searches (3 per candidate, 20 total) and candidates (8) and topics (4), and report a `CostRecord` in the patch.
The MCP server keeps a per-user monthly premium count (suggest 1) and refuses new premium runs once reached.

**3. Isolated environments + caps (Power Platform admin center > Licensing > Copilot Studio).**
- *WorkWrapped Premium* environment (Production or Sandbox, Europe region preferred): **Manage Copilot Credits** -
  allocate e.g. `expected premium users x 625` credits/month, clear **Draw from the available capacity in my
  tenant**, and do **not** link a pay-as-you-go billing plan unless finance approves (Azure budgets only notify;
  they don't stop usage). This allocation is the hard ceiling.
- **Agent monthly limit** on *WorkWrapped Premium* (Manage Agents > Set limit > **Stop usage**, notify at 80 %).
  Applied with a delay and only after the agent has consumed credits, so it backs up - never replaces - the
  environment allocation.
- *WorkWrapped* (standard) environment: allocation 0, tenant draw off, no PAYG, so any accidentally billable usage
  (for example an unlicensed user) is blocked instead of charged. **Open risk:** Learn says licensed users "might
  not be blocked" by enforcement but doesn't state how a zero-allocation environment treats non-billed usage -
  test before rollout; if licensed users are blocked, allocate a small buffer (e.g. 500 credits) instead.
- Note: PAYG billing plans attach only to Production/Sandbox environments; the current Developer environment can
  only use prepaid allocation, and since 2026-09-01 Developer environments are billed for Copilot-harness usage.

**4. Cowork spending policy (Microsoft 365 admin center > Copilot > Cost Management).** A spending policy is what
grants Cowork access: scope it to an Entra group *WorkWrapped Premium Users* with a per-user monthly limit of
~650 credits. Limits are enforced asynchronously (a running task can overrun), so the skill's own budget is the
first line of defence. Cowork and Copilot Studio draw on the same prepaid pool - coordinate allocations in both
admin centres.

**5. Channel and licence hygiene for GBP 0.** Share the standard agent and the declarative agent only with
Microsoft 365 Copilot-licensed security groups; Integrated (Entra) auth; publish only to Teams and Microsoft 365
Copilot (no demo website / web chat); keep deep reasoning, prompts-in-flows, autonomous triggers and the Work IQ
API out of Version A.

**6. Measurement loop.** After each pilot batch, read PPAC consumption (billed vs non-billed credits per agent and
environment), M365AC Cost Management (Cowork / Work IQ, refreshed every 2-4 hours) and Cowork `/cost`; compare with
estimates; adjust `maxCredits`, the agent limit and the environment allocation. Record findings here and in the
capability matrix "Observed cost" column.
