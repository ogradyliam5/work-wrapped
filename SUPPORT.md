# Getting help

WorkWrapped is an open-source project maintained by volunteers. There is no paid support, but there
are a few good places to get help.

## Where to ask

| You want to | Go to |
|---|---|
| Ask a question, share an idea or show what you built | [GitHub Discussions](https://github.com/ogradyliam5/work-wrapped/discussions) |
| Report a bug | [Open a bug report](https://github.com/ogradyliam5/work-wrapped/issues/new?template=bug_report.yml) |
| Get help deploying to your own tenant | [Open a deployment help request](https://github.com/ogradyliam5/work-wrapped/issues/new?template=deployment_help.yml) |
| Suggest a feature | [Open a feature request](https://github.com/ogradyliam5/work-wrapped/issues/new?template=feature_request.yml) |
| Report a security problem | **Privately**, as described in [SECURITY.md](SECURITY.md). Never in a public issue. |

Search the existing issues and discussions first. Someone may already have hit the same problem.

## What to include

The more of this you include, the faster someone can help:

- **What you were doing** and what you expected to happen.
- **What happened instead**, with the exact error message.
- **Steps to reproduce.** Say whether it happens in demo mode ("Try it with a sample year"). If it does,
  it is much easier for us to reproduce.
- **Deployment type**: demo mode, local development, or your own tenant.
- **Where it ran**: the standalone web app, Teams, or Microsoft 365 Copilot (MCP App or agent).
- **Browser and operating system**, and for local work your Node.js and pnpm versions
  (`node --version`, `pnpm --version`).
- **The version or commit** you are running.
- **Logs**: the browser console, the MCP server output or the CLI output.

### Redact before you post

Issues and discussions are public. Before posting logs, screenshots or configuration, remove:

- tenant IDs, client (application) IDs and object IDs;
- your own hostnames and URLs;
- email addresses, names and any content from your mailbox, chats, calendar or files;
- tokens, secrets and anything starting with `eyJ` (a JSON Web Token).

Replace them with placeholders such as `<tenant-id>`, `<web-host>` or `user@example.com`. If you
cannot share something without exposing personal data, say so and a maintainer will suggest a safer
way.

## Documentation

- [README](README.md): what WorkWrapped is and the quick start.
- [Contributing](CONTRIBUTING.md): setup, the dev loop and the product rules.
- [Architecture](docs/architecture.md): how the pieces fit together.
- [Deployment](docs/deployment.md): deploying WorkWrapped to your own tenant, the tiers, the Copilot
  add-on, updating and removing it.
- [Microsoft Graph acquisition](docs/graph-acquisition.md): which data is read, with which permissions.
- [Metrics](docs/metrics.md) and [story](docs/story.md): what every number and scene means.
- [Providers](docs/providers.md) and [costs](docs/costs.md): how Copilot's wording changes are
  checked, and what WorkWrapped costs to run.
- [MCP Apps](docs/mcp-apps.md): the MCP server, its tools and its configuration.
- [Capability matrix](docs/capability-matrix.md): what each Microsoft 365 host supports.

## Response times

Maintainers answer when they can, usually within a week. Clear reports with reproduction steps get
answered first. Please don't ping maintainers directly or reopen closed issues to get attention.
