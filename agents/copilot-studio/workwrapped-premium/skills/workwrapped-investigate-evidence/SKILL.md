---
name: workwrapped-investigate-evidence
description: Runs targeted, read-only Work IQ searches for the selected WorkWrapped candidates within the reporting period. Use only after candidates and topics have been selected in a WorkWrapped premium research request.
---

# Targeted evidence investigation

Budget: at most **3** searches per candidate and **20** searches in total. One pass, no retries beyond one
rephrased query when a search returns nothing.

1. For the evidence ids already cited by a candidate, call `get_achievement_evidence` once per candidate to see
   titles, dates, sources and (if allowed) excerpts. Do not open other WorkWrapped data.
2. Build Work IQ queries from: candidate title keywords, project name, aliases and codes, and a date window of
   the candidate date +/- 30 days clipped to the reporting period. Prefer the workloads that produced the
   original evidence (mail, Teams, files, calendar).
3. Look specifically for: a completion/announcement (did it happen, when), who led or delivered it (names or
   roles next to the employee's), a documented outcome (closure report, release note, sign-off, customer
   message), quantified impact (numbers with units and source), and anything contradicting the claim
   (postponed, cancelled, still a draft, owned by someone else).
4. Record each new item as evidence: source type, a stable source id, title, date, the employee's relationship
   (authored, recipient, organiser, attendee, mentioned, modified, created, assigned), a link if Work IQ returns
   one, and an excerpt of at most 280 characters only if snippets are allowed.
5. Never use write operations, never message anyone, never browse the web, never open content outside the
   employee's access. Stop searching a candidate as soon as occurrence, contribution and outcome are clear.
6. Continue with `workwrapped-verify-achievement`.
