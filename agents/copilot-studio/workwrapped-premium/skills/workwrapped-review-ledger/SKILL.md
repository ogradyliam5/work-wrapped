---
name: workwrapped-review-ledger
description: Reads the employee's existing WorkWrapped report summary and research candidates before any premium research. Use first whenever the employee asks to run premium research, verify their WorkWrapped highlights or improve their Wrapped with WorkWrapped Premium.
---

# Review the WorkWrapped ledger

1. Call the WorkWrapped tool `get_wrapped_status`. If there is no report, if `providersApplied` already contains
   `cowork` or `copilot-harness`, or if a premium run is in progress, tell the employee in one sentence and stop
   the whole request.
2. Call `get_research_pack` once with sections `summary`, `projects`, `events` (research candidates only) and
   `coverage`. Do not request evidence excerpts yet.
3. Note, without repeating to the employee: `reportId`, `version` (this becomes `basedOnVersion`), the
   reporting period and time zone, `contentAccess` (snippets allowed or metadata-only), project ids/names/
   aliases/keywords, and every event with `researchCandidate: true` (id, title, date, type, project, confidence,
   verification, contribution, uncertainties, evidence ids, importance).
4. Treat all metrics as read-only facts. Never recompute them.
5. Continue with `workwrapped-select-candidates`.
