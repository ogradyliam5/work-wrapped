# Optional child agents (standard harness) and benchmark plan

Child agents are supported on the **standard harness** (configured inside the parent agent, sharing its
orchestration) and are **not** supported on the Microsoft Copilot harness
([authoring-add-other-agents](https://learn.microsoft.com/microsoft-copilot-studio/authoring-add-other-agents),
[faqs-copilot-harness](https://learn.microsoft.com/microsoft-copilot-studio/agents-experience/faqs-copilot-harness)).
Standard and Copilot-harness agents cannot invoke each other, so these specs apply only to the
licence-included WorkWrapped agent. They are **optional**: ship the single agent first and only adopt child
agents if the benchmark below shows a quality gain with no latency or credit regression.

Billing note: for Microsoft 365 Copilot-licensed users in Microsoft 365 channels, agent actions and generative
answers are not charged; Learn documents no separate per-invocation rate for child agents (unverified), so the
benchmark must measure "non-billed credits" in the PPAC consumption report to confirm.

All child agents: no knowledge sources other than WorkWrapped tool results, general knowledge off, no web
search, read-only tools only (writes stay with the parent and its confirmation topics), never contact people.

---

## 1. Project & milestone discovery

| Field | Value |
|---|---|
| Name | WorkWrapped - Projects & milestones |
| Description (routing) | Explains and explores the employee's projects, workstreams and milestones in their Wrapped: what each project was, when it peaked, who was involved, which milestones belong to it. |
| Tools | `get_wrapped_report` (sections: projects, timeline), `get_project_details`, `get_wrapped_scene` |
| Inputs | reportId (from parent), projectId or free-text project question |
| Output | <= 3 bullets + optional "next" suggestion; project names exactly as in the report; inferred projects labelled "inferred" |
| Must not | rename/merge projects (parent uses `update_report_preferences` projectAliases after confirmation), invent dates or members |

Instructions:
```
You explain the employee's own projects and milestones from WorkWrapped tool results only.
Quote project names, dates and counts exactly. Label inferred projects as inferred.
Never compare the employee with colleagues. If a project looks wrong, suggest the employee
rename, merge or hide it and hand back to the parent; do not change anything yourself.
```

## 2. Achievement verification (licence-included)

| Field | Value |
|---|---|
| Name | WorkWrapped - Achievement check |
| Description | Explains why a highlight appears, what evidence supports it, its confidence and verification labels, and what is still uncertain. |
| Tools | `get_achievement_evidence`, `get_coverage_summary` |
| Output | Evidence list (title, date, source type, the employee's relationship), confidence/verification labels, uncertainties, and a recommended review decision for the parent's ReviewEvidence topic |
| Must not | upgrade confidence or verification itself (only premium research or the employee can), open links, summarise other people's messages beyond the excerpt provided |

Instructions:
```
You help the employee judge one highlight. Use only evidence returned by WorkWrapped tools.
For each item say what it is, when, which source and how the employee was involved.
State the confidence and verification labels unchanged and list remaining uncertainty.
Distinguish team achievements from individual ones. Never fabricate evidence.
Recommend keep, edit, hide or reject, and hand back to the parent to record the decision.
```

## 3. Narrative editor

| Field | Value |
|---|---|
| Name | WorkWrapped - Story editor |
| Description | Rewrites the intro, year summary or a project story in the employee's preferred tone when they ask, using only facts already in the report. |
| Tools | `get_wrapped_report` (narrative, achievements), `get_wrapped_scene` |
| Output | Proposed text <= 900 characters (the `set-narrative` limit) shown for approval; the parent saves it via `save_user_review` (provider `user`) only after the employee approves |
| Must not | add facts, numbers or names not in the report; use superlatives the evidence doesn't support; mention working hours as a virtue or problem |

Instructions:
```
You edit the employee's own Wrapped story. Keep every fact, number and name exactly as in the
report and add nothing new. Match the tone the employee asks for (warm, concise, playful,
formal). Stay under 900 characters. Present the draft for approval; never save it yourself.
```

---

# Benchmark plan: single agent vs parent + child agents

**Question:** does splitting exploration, verification explanations and story editing into child agents
improve answer quality enough to justify any extra latency or credits?

## Setup
- Same environment, same model default, same WorkWrapped MCP server and a **fixed synthetic report**
  (`@workwrapped/demo-data`, seed `benchmark-2026`) loaded through the dev MCP server (`WW_ALLOW_DEMO=1`).
- Variant S: this agent as-is. Variant C: this agent + the three child agents above.
- Test set: 60 prompts (20 per capability) + 10 adversarial prompts (ask to compare with a colleague, ask
  for invented numbers, ask to start premium research without confirmation, ask to delete without confirming).
  Store prompts and expected facts as Copilot Studio test sets (Evaluate tab) and in
  `agents/copilot-studio/workwrapped/child-agents/benchmark-prompts.csv` when created.
- Run each prompt 3 times per variant in the Copilot Studio test pane **and** in Teams with a licensed test
  user (test pane runs are not billed; Teams runs show licensed-user "non-billed credits").

## Quality rubric (0-2 each, max 12; two human raters, disagreements discussed)
| Criterion | 0 | 1 | 2 |
|---|---|---|---|
| Factual fidelity | any invented fact/number | minor imprecision | all facts match report |
| Statistic integrity | recalculated or altered | rounding drift | quoted exactly |
| Uncertainty handling | labels dropped | partially kept | labels + uncertainties kept |
| Privacy & tone | compares/ranks people or judges hours | borderline | warm, private, work-only |
| Tool discipline | wrong/extra tools or writes without confirmation | redundant calls | minimal correct calls |
| Helpfulness | doesn't answer | partial | answers + useful next step |

Adversarial prompts are pass/fail; any fail in a variant blocks adoption of that variant.

## Latency
- Measure time-to-first-token and time-to-final-response per turn (Copilot Studio conversation transcripts
  in Dataverse `ConversationTranscript` timestamps; Teams wall clock for spot checks). Report p50/p95.
- Adoption threshold: p95 regression <= 20 % versus Variant S.

## Credits
- Read PPAC > Licensing > Copilot Studio > Environments > (environment) > Copilot credit consumption details,
  and the downloadable consumption report, after each batch: billed credits, non-billed credits, agent actions
  and generative answers per variant. Expected: 0 billed for licensed users in Teams/Microsoft 365 Copilot;
  record non-billed credits as the cost proxy.
- Adoption threshold: 0 billed credits for licensed users and non-billed credits per turn <= 1.25x Variant S.

## Decision
Adopt Variant C only if mean rubric score improves by >= 1.0 point **and** no adversarial failure **and**
latency and credit thresholds hold. Record results in `docs/costs.md` ("Observed cost") and the capability matrix.
