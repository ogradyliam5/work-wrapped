# WorkWrapped handoff file (`workwrapped-handoff-{reportId}.json`)

The WorkWrapped web app writes this file to the employee's own OneDrive (`/WorkWrapped/`) when the
employee chooses **Request premium research > Copilot Cowork**. It is a *minimal projection* of the
report: only what targeted research needs. It never contains metrics the research layer could
overwrite, collaborator rankings, or other people's data beyond names already visible in evidence titles.

The producer is `buildCoworkHandoff()` in `@workwrapped/providers`; if that implementation and this
description disagree, the implementation wins and this file should be updated.

```jsonc
{
  "kind": "workwrapped-handoff",
  "schemaVersion": "1.0.0",
  "reportId": "rpt_2026_x1y2",
  "basedOnVersion": 3,                     // copy into patch.basedOnVersion
  "createdAt": "2026-12-06T10:15:00+00:00",
  "provider": "cowork",                    // the ONE premium provider chosen for this report
  "period": { "kind": "calendar-year", "start": "2026-01-01", "end": "2026-12-31", "timeZone": "Europe/Dublin", "label": "2026" },
  "user": { "firstName": "Aoife", "timeZone": "Europe/Dublin", "homeDomains": ["contoso.com"] },
  "contentAccess": "metadata-and-snippets", // or "metadata-only": then never put excerpts in evidence
  "budget": {
    "maxCredits": 380,                     // stop researching before exceeding this
    "creditPriceGbp": 0.008,               // used for cost.estimatedGbp
    "ceilingGbp": 5
  },
  "limits": { "maxCandidates": 8, "maxTopics": 4, "maxSearchesPerCandidate": 3, "maxSearchesTotal": 20 },
  "projects": [
    { "id": "prj_atlas", "name": "Atlas migration", "aliases": ["ATL"], "keywords": ["cutover", "atlas"], "firstActivity": "2026-02-03T09:00:00+00:00", "lastActivity": "2026-10-28T17:00:00+00:00" }
  ],
  "candidates": [
    {
      "eventId": "evt_9k2",
      "projectId": "prj_atlas",
      "type": "go-live",
      "title": "Atlas production cutover",
      "date": "2026-06-14T08:00:00+00:00",
      "description": "Mail thread announcing the Atlas cutover completed over the weekend.",
      "assertion": "completed",
      "contribution": "unknown",
      "confidence": "possible",
      "verification": "unverified",
      "importance": 0.81,
      "researchCandidate": true,
      "uncertainties": ["Employee's role in the cutover is unclear"],
      "evidenceIds": ["ev_m_123", "ev_c_456"]
    }
  ],
  "evidence": [
    { "id": "ev_m_123", "sourceType": "mail-received", "title": "Atlas is live!", "occurredAt": "2026-06-14T09:12:00+00:00", "authorRelationship": "recipient", "link": "https://outlook.office.com/...", "excerpt": "Huge thanks to the cutover team..." }
  ]
}
```

Rules for the research layer:

- Treat `candidates` as the **only** research targets. Select at most `limits.maxCandidates` (8).
- Evidence ids you cite in `update-event.addEvidenceIds` / `add-event.event.evidenceIds` must either be
  ids from this file or ids of new evidence you include in the patch `evidence` array.
- `basedOnVersion` must be copied unchanged; WorkWrapped rejects a patch computed against a stale version.
