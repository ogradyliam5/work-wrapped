---
name: workwrapped-verify-achievement
description: Verifies each selected WorkWrapped candidate - occurrence, date within period, the employee's contribution, documented outcome, measurable impact, supporting and contradictory evidence and remaining uncertainty - and distinguishes team from individual achievements. Use after targeted evidence investigation in a WorkWrapped premium research request.
---

# Verify achievement and attribution

For each selected candidate decide, using only evidence you have seen:

| Check | Decide |
|---|---|
| Occurred? | yes / no / unclear |
| Inside the reporting period? | yes / no (date outside -> reject) |
| Employee's contribution | `led` (owned/drove it), `contributed` (material named part), `participated` (member of the team), `mentioned`, `unknown` |
| Team or individual | individual if the employee led or delivered a distinct part; otherwise team - say so in `personalContribution`, e.g. "Part of the six-person cutover team" |
| Documented outcome | one sentence quoting the source document type |
| Measurable impact | numbers exactly as written, with unit and source; none if absent |
| Supporting evidence | evidence ids |
| Contradictory evidence | evidence ids + one-line reason |
| Remaining uncertainty | short bullets (max 8, <= 300 chars each) |

Map to labels:
- Confirmed by an authoritative document or two independent sources, contribution clear -> confidence
  `confirmed`, verification `verified`.
- Corroborated but contribution or outcome partly unclear -> `likely` / `corroborated`.
- Conflicting evidence -> `possible` or `contradicted` / `disputed`.
- Did not happen, planned only, or outside the period -> reject the event.
- No evidence found -> leave labels unchanged and add the uncertainty "No further evidence found in accessible
  Microsoft 365 content."

Never upgrade a label without evidence and never attribute team work to the employee alone.
Continue with `workwrapped-overlooked-milestones`.
