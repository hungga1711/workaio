# Workaio documentation

For people who change the code. To install and run Workaio, start with the [README](../README.md) and the
[self-host guide](../infra/production/README.md).

## Start here

1. [CONTRIBUTING.md](../CONTRIBUTING.md): run it from source, the ground rules, the checks before a pull request.
2. [AGENTS.md](../AGENTS.md): the repository map and conventions (written for coding agents, useful to everyone),
   then the guide of the area you change: [backend](../backend/AGENTS.md), [web](../frontend/web/AGENTS.md),
   [infra](../infra/AGENTS.md).
3. [System design](architecture/system-design.md): the six rules every change follows, then what runs where.
4. [Why it is built this way](architecture/decisions.md): the decisions behind the code.

## Reference

| Page | What it covers |
|---|---|
| [System design](architecture/system-design.md) | The server and its modules, request path, auth, realtime, search, files, meetings, AI, Admin › Overview's "Needs you" list, security, failure modes, deployment, testing |
| [Database](database/README.md) | One database, a schema and role per module, migrations; one page per module with ER diagrams |
| [Events](events/README.md) | Outbox → relay → consumers in the same process; the [catalog](events/catalog.md) of every event; [realtime](events/README.md#realtime-socketio) Socket.IO events |
| [Public API](api/README.md) | The REST API for integrations, described in [`openapi.json`](api/openapi.json) (generated, checked in CI) |
| [Design system](../DESIGN.md) | Fonts, colours, spacing and components for the web app |

## Features, how they work

| Page | What it covers |
|---|---|
| [Agent workflows](architecture/agent-workflows.md) | Tasks handed to agents: inputs, environments, resources, checks, guardrails, outputs, the runner; a task's [agent map](architecture/agent-workflows.md#agent-map); AI › [Processes](architecture/agent-workflows.md#processes): recurring work redesigned with AI, assigned, measured before and after. [Questions](architecture/agent-questions.md) an agent asks people |
| [The assistant](architecture/ai-workspace-assistant.md) | AI › Ask, `@AI` in channels and comments: retrieval, tools with the asker's access, confirm before changes |
| [AI on a task](architecture/task-ai-chat.md) | Asking AI about a task; AI writing a task's title and description |
| [AI Insights](ai-insights.md) | What the browser extension records and does not, who sees what, the safety net, importing a provider's export; [notice and policy templates](ai-insights/templates/), the [compliance pack](compliance.md) |
| [Browser extension](extension/what-is-sent.md) | What it sends; [privacy policy](extension/privacy-policy.md), [installing it for a whole company](extension/enterprise-install.md) and the [store listing](extension/store-listing.md) |
| [Integrations](integrations/hub.md) | GitHub, GitLab and Figma on tasks, and how to write one; [task sync](integrations/task-sync.md), [importers](integrations/importers.md), [MCP server](integrations/mcp.md), [MCP client](integrations/mcp-client.md), [AI on people's computers](integrations/ai-on-computers.md) |
| [Audit trail](architecture/audit-log.md) | Admin › Activity log: how entries are made, coverage, retention |

## Running it

[Local development](runbooks/local-development.md) · [operations](runbooks/operations.md) ·
[backup and restore](runbooks/backup-restore.md) · [upgrade](runbooks/upgrade.md)

## Conventions for this folder

- Docs describe the code as it is and cite files (`backend/server/src/modules/work/outcomes.ts`) so readers can check.
- A change that adds a table, an event, a module or a decision updates the matching page in the same pull request.
- Diagrams are SVG files in [`diagrams/`](diagrams/), embedded in the pages above.
- The README's pictures come from the live demo: `node tooling/scripts/readme-images.mjs` (see its header).
- The `wos_` prefix (API keys, the session and locale cookies, the `x-wos-csrf` header) and the name `workspace` in
  database roles, event topics and headers are contracts with installations and integrations: do not rename them.
