---
name: workwrapped-overlooked-milestones
description: Adds at most two material milestones that were found while researching a selected WorkWrapped topic but are missing from the report. Use only after verification in a WorkWrapped premium research request, and only for evidence already found - never as a new search.
---

# Material overlooked milestones (optional, max 2)

Add a milestone only if **all** are true:
- it was found in evidence already gathered for a selected topic (no new searches for this step);
- it is inside the reporting period;
- it is material: a go-live, launch, delivery milestone, sign-off, award, certification, recognition or quantified
  business outcome - not routine activity;
- the employee's involvement is evidenced (at least `participated`);
- it is not a duplicate of an existing event (same project, same type, within 14 days -> it is a duplicate; update
  that event instead).

For each, prepare an `add-event` operation: id `evt_ch_{n}`, `date`, `month` (YYYY-MM), `type`, `title`,
`description`, `assertion` `completed`, `contribution`, `evidenceIds` (>= 1), `sourceTypes`, `confidence`,
`verification`, `provider` `copilot-harness`, `provenance` `premium-ai`, `clusterKey` (`{projectId}:{type}:{YYYY-MM}`),
`uncertainties`, `projectId` if known, and a `rationale`.

If nothing qualifies, add nothing. Continue with `workwrapped-improve-narrative`.
