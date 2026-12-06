---
name: workwrapped-improve-narrative
description: Proposes an improved WorkWrapped project story only when verified premium research facts make it materially more accurate. Use after verification in a WorkWrapped premium research request; skip when nothing material changed.
---

# Improved narrative (only when justified)

1. Propose a `set-narrative` operation with section `project-story` and `refId` = projectId **only** when a
   researched project's story would otherwise be wrong or materially incomplete (for example the employee led
   the go-live but the story says they attended).
2. Use only verified facts from this request and facts already in the report. No new numbers, names or claims.
3. Second person, warm and specific, <= 900 characters, no superlatives the evidence doesn't support, nothing
   about working hours, nothing about other people's performance.
4. At most one narrative operation per researched project and never for `intro`, `year-summary` or
   `looking-ahead`, and never `set-archetype`.

Continue with `workwrapped-build-patch`.
