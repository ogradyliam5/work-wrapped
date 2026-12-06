# WorkWrapped Adaptive Cards (Teams, schema 1.5)

| Card | Sent by | Actions |
|---|---|---|
| `invitation.card.json` | Flow `ww-send-invitation` (Post adaptive card **and wait** as the agent) | `Action.Submit`: Generate my Wrapped / Tell me more / Not now / Do not remind me (the flow reads `submitActionId` = button title) |
| `progress.card.json` | Agent topic CheckProgress (mirrored in Power Fx) | `Action.OpenUrl` Open WorkWrapped |
| `completion.card.json` | Flow `ww-completion-notification` | `Action.OpenUrl` Open my Wrapped / Review evidence |
| `premium-offer.card.json` | Agent topic RequestPremiumResearch (mirrored in Power Fx) | none - confirmation is a separate explicit question |
| `highlights.card.json` | Produced by `request_report_export` (format `highlights-card`) for the employee to post themselves | `Action.OpenUrl` View shared highlights |

Each card has a `*.sample.json` with values for every `${token}`. Power Automate does **not** support Adaptive Card
templating, so flows fill tokens themselves (string interpolation in a Compose action) and agent topics rebuild the
card as a Power Fx record; keep those copies in sync with these files.

Rules: version 1.5 (Copilot Studio documents Teams as limited to 1.5), no `Action.Execute` (not supported in the
Microsoft Copilot channel), `Action.Submit` only on cards posted with *Post adaptive card and wait for a response*
(the documented response path), and the invitation must never imply a report already exists.

Validate with `node agents/teams/cards/validate.mjs` (JSON parses, v1.5, no `Action.Execute`, every `${token}` has a
sample value, and the rendered card parses with no leftover tokens).
