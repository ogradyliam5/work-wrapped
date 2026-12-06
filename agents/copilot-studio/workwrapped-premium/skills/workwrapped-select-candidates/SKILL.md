---
name: workwrapped-select-candidates
description: Selects at most eight WorkWrapped research candidates in at most four research topics where verification could materially improve significance, attribution or evidential quality. Use immediately after reviewing the WorkWrapped ledger in a premium research request.
---

# Select candidates (max 8) and topics (max 4)

1. Start from events with `researchCandidate: true`. If there are none, tell the employee premium research would
   not add value, and stop the whole request without submitting a patch.
2. Rank by: importance (high first), then weak confidence (`possible`, `unverified`), then unclear contribution
   (`unknown`, `mentioned`), then missing outcome or impact. Skip candidates whose confidence is already
   `confirmed` and verification `verified`.
3. Keep at most **8**. Group them into at most **4** research topics, normally one per project; merge small
   projects into one topic rather than exceeding four.
4. Tell the employee in one message: the topics and the candidate titles, and that research is limited to these.
   Continue without waiting unless they object; if they remove items, drop them - never add replacements beyond 8.
5. Continue with `workwrapped-investigate-evidence`.
