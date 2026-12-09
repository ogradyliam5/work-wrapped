# Security policy

WorkWrapped reads an employee's own Microsoft 365 mail, calendar, chat, file and task metadata. We take
reports about anything that could expose that data, or let someone act as another user, seriously.

## Supported versions

WorkWrapped is pre-1.0. Security fixes go into the `main` branch and the latest release only. If you
run your own deployment, stay on the latest release.

| Version | Supported |
|---|---|
| Latest release | Yes |
| `main` | Yes (fixes land here first) |
| Older releases | No |

## Reporting a vulnerability

**Please do not open a public issue, discussion or pull request for a security problem.**

Report it privately through GitHub Security Advisories:

1. Go to <https://github.com/ogradyliam5/work-wrapped/security/advisories/new>, or open the repository's
   **Security** tab and choose **Report a vulnerability**.
2. Describe the problem, the affected component (web app, MCP server, MCP App, CLI, export, agents,
   registration script) and the version or commit.
3. Give steps to reproduce, ideally against demo mode or your own test tenant, and the impact you
   expect.

There is no security email address. The advisory form keeps the report private between you and the
maintainers, and lets us work on a fix with you before anything is published.

Please redact real tenant IDs, client IDs, hostnames, email addresses, tokens and any personal data from
your report. A token you include, even an expired one, should be treated as compromised.

## What to expect

These are targets for a small volunteer-run project, not contractual commitments.

| Stage | Target |
|---|---|
| Acknowledge your report | Within 3 working days |
| Initial assessment and severity | Within 10 working days |
| Fix or mitigation for critical and high severity | Within 30 days of confirmation |
| Fix for medium and low severity | Within 90 days, or in the next release |

We will keep you updated in the advisory thread, agree a disclosure date with you, and credit you in
the published advisory and the changelog unless you would rather stay anonymous.

## How WorkWrapped handles data and identity

Knowing the intended design helps you judge whether something is a vulnerability. The details are in
[docs/architecture.md](docs/architecture.md), [docs/graph-acquisition.md](docs/graph-acquisition.md) and
[docs/mcp-apps.md](docs/mcp-apps.md).

- **Delegated access only.** WorkWrapped reads only the signed-in user's own data, with delegated
  Microsoft Graph permissions, metadata first. It uses no application permissions, no tenant-wide
  exports and no metered export APIs. An administrator's identity can never be used to read anyone
  else's data.
- **Generation runs in the user's browser.** The web app reads Graph with the user's own token and
  analyses the data locally. No WorkWrapped server receives mailbox, chat or calendar content.
- **Tokens stay in the browser session.** The web app configures MSAL with a `sessionStorage` cache.
  Tokens are not written to `localStorage`, IndexedDB, URLs, logs or rendered UI. The Graph client only
  sends bearer tokens to Microsoft Graph and checks every absolute `nextLink` against that origin. The
  web app ships a strict Content Security Policy.
- **MCP server authentication.** In production (`WW_AUTH=entra`) every request needs a Microsoft Entra
  ID bearer token. The server checks the signature against the tenant's signing keys, the issuer (only
  allowed tenants), the audience, expiry and the `access_as_user` scope; app-only tokens are rejected,
  and calling client apps can be allow-listed. It reaches the user's OneDrive with an on-behalf-of (OBO)
  token for that same user. Every tool resolves the caller on the server and no tool accepts a user id,
  so one user cannot read another user's report. CORS and Host-header allow-lists apply, and export
  links are HMAC-signed and short-lived.
- **Data stays inside the tenant.** The report lives in the browser's IndexedDB and, optionally, in the
  user's own OneDrive (`/WorkWrapped`). It does not leave the Microsoft 365 tenant except to Microsoft
  Graph and Microsoft 365 Copilot services, and the optional AI providers only return validated patches.
  The MCP server, hosted by whoever deploys it, reads the report on behalf of the caller and keeps no
  copy.
- **Sharing strips detail.** Share bundles and the portable HTML export leave out evidence, excerpts,
  links and email addresses, and contain only the slides the user picked.

## Scope

### In scope

Vulnerabilities in the code in this repository, including:

- Reading, changing or deleting another user's report or data, through the web app, the MCP server, the
  MCP App or export links.
- Authentication or authorisation bypass on the MCP server: weaknesses in token validation (signature,
  issuer, audience, scope, expiry, app-only tokens), the on-behalf-of flow, or the CORS and Host-header
  checks.
- Tokens leaking to a non-Microsoft origin, or into URLs, logs, persistent storage or rendered UI.
- Cross-site scripting or script injection in the web app, the MCP App or the portable HTML export,
  for example through report content, Graph data or the export data island.
- Forging, replaying or extending export links.
- Share bundles or portable exports that leak evidence, excerpts, links, email addresses or slides the
  user did not choose.
- Bypassing patch validation so an AI provider can change metrics, add events without evidence or
  exceed its authority.
- Requesting Graph permissions beyond those documented, or reading data the user did not choose to
  include.
- A server build keeping a token, or any mail, chat, calendar or file content, beyond the build.
- An administrator, or whoever runs the subscription, being able to read someone's story or data.
- Secrets or tenant-specific identifiers committed to the repository.
- Vulnerable dependencies, where the vulnerable code can actually be reached in WorkWrapped.

### Out of scope

- Vulnerabilities in Microsoft 365, Microsoft Entra ID, Microsoft Graph, Microsoft 365 Copilot, Copilot
  Studio, Teams or Azure themselves. Report those to the
  [Microsoft Security Response Center](https://msrc.microsoft.com/).
- Problems that come only from how a particular organisation configured its own deployment, such as its
  app registration, admin consent or hosting, unless our defaults, scripts or documentation caused them.
- Behaviour of the local development mode (`WW_AUTH=dev`), which uses a fixed dev user and synthetic data
  and is documented as never for real data, unless a production configuration can fall back to it.
- A user seeing their own data. WorkWrapped is designed to show the signed-in user their own Microsoft
  365 activity.
- Denial of service by request volume, and the absence of rate limiting on the MCP server (a known gap).
- Findings from automated scanners without a demonstrated impact on WorkWrapped.
- Social engineering, phishing and physical attacks.

## Testing safely

- Test against demo mode, a local build or a tenant and deployment you own.
- Never access, change or keep anyone else's data. If you come across real personal data, stop, do not
  keep a copy, and tell us in your report.
- Do not run tests against someone else's deployment of WorkWrapped without their permission.
- Do not start paid AI runs, or consume Copilot credits, on anyone else's tenant.

If you act in good faith and follow this policy, we will not pursue or support legal action against
you for your research.
