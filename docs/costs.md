# What WorkWrapped costs to run

WorkWrapped has one running cost: the App Service that serves it. Stories are built in each person's
browser, so the cost doesn't grow with how many stories are made. There is no database, no AI service
and no per-story charge. **Observed cost: not yet measured** on a live deployment; the figures below
are Azure's list prices.

## Tiers

Prices are from Azure's retail price API for North Europe on 2026-12-08, at 730 hours a month, in euro.
The Cloud Shell installer shows the same estimates in euro and US dollars (Azure's base currency: about
$0, $13 and $60 to $180) and links to the [Azure pricing calculator](https://azure.microsoft.com/pricing/calculator/)
for your region and currency.

| Tier | Roughly for | What it deploys | Per month |
|---|---|---|---|
| **Free** (default) | Trying it, up to ~100 people | App Service F1: 60 CPU minutes a day and about 165 MB outbound a day. The web bundle is about 1 MB compressed, so that is roughly 150 first visits a day. The Copilot add-on builds one story at a time. | €0 |
| **Team** | Up to ~2,000 | App Service B1, always on, several Copilot builds at once (3) | ~€12 |
| **Organisation** | 2,000+ | App Service P0v3 with autoscale (1 to 3 instances), and Table storage for Copilot build progress; 3 builds per instance, 6 across instances | ~€56–€170, plus a few cents for storage |

- **Free never bills.** When it uses its daily quota it pauses for the rest of the day and starts again
  the next day. The first visit after a quiet spell can take up to a minute.
- **Custom domains need Team or above**, with a free managed certificate.
- **Choosing a tier.** The Cloud Shell installer recommends Free up to 100 people, Team up to 2,000 and Organisation
  above that; any tier can be chosen. Moving up or down means deploying again, which upgrades in place
  ([deployment.md](deployment.md#changing-tier-and-updating)).
- **Organisation's range** is the autoscale range: one P0v3 instance most of the time, up to three
  under load. Table storage holds a few rows of build progress per active build (no content), which
  costs cents.

## What costs nothing

| Item | Why |
|---|---|
| The app registration, the managed identity | Microsoft Entra ID objects; no charge |
| The Teams app | You upload it; nothing is published to a store |
| Microsoft Graph reads | Delegated Graph calls have no per-call charge |
| Storing stories | In each person's browser and their own OneDrive, within their existing quota |
| The Copilot add-on's AI | The server makes no model calls. Copilot runs under the person's own Microsoft 365 Copilot licence. |

## The Copilot add-on

- **Licences.** People use the add-on in Copilot chat with a Microsoft 365 Copilot licence. Everyone
  else uses the web app or the Teams tab, which need no Copilot licence.
- **Compute.** A build in Copilot runs on your App Service, in memory. On Free it competes for the
  60 CPU minutes a day (one build at a time); Team and Organisation have room for several at once.
- **No metered AI.** WorkWrapped never calls a metered model API (no Copilot Credits, no Azure OpenAI).
  Copilot's suggestions for wording come from the person's own Copilot session and are checked before
  they're applied ([providers.md](providers.md)).
- **Unconfirmed:** whether Microsoft 365 Copilot Business counts as a licence for agents in Copilot chat
  at no extra charge. Test with one licensed user before rollout.

## Keeping the bill to what you chose

- The template deploys only the tier you pick. Nothing scales beyond Organisation's three instances.
- Moving down from Organisation leaves its storage account and autoscale setting in place; delete them
  by hand ([deployment.md](deployment.md#changing-tier-and-updating)).
- Removing WorkWrapped is deleting the resource group and the app registration
  ([deployment.md](deployment.md#removing-workwrapped)).
