# Architecture overview

Workaio is self-hosted and single-workspace: **one installation = one company**, created once at `/setup`. It runs the company's tasks and chat with its own AI built in: processes redesigned with AI, tasks handed to agents, and whether that helped, plus what staff do with ChatGPT, Claude, Gemini and Copilot (through a browser extension, off by default). The AI is the company's own; new features may assume one is connected ([why](decisions.md#ai-integrated-first)). Licence: MIT.

This is the page to read first. The packages and some identifiers still say `workspace` (the product's name until 1.1.0).

```
 Browser ──► Caddy ──┬─► app: web (Next.js 15 BFF, :3000) ──► app: server :4000 gateway ──in memory──► every module
   │                 │     sessions in Postgres (web)           JWT (identity) → principal            identity, platform,
   │                 │     tokens never in browser JS           → signed internal token (60s)         chat, home, work,
   │                 │                                                                                employee, ai, search
   │                 ├─► server :4000 /socket.io (WebSocket only, ticket from the gateway), /storage (local files),
   │                 │     /api/mcp (+ OAuth), API-key calls, workflow runner and hooks
   │                 └─► files domain ─► S3 (SeaweedFS/R2, optional), presigned URLs only
   │
   │  each module: own Postgres schema and role + outbox ─► relay ─► the consuming modules, same process
   │                                                              ├─► home projector, employee, chat, work, ai, platform webhooks + audit
   │                                                              └─► search module ─► Postgres (search)
   └── meetings: browser ⇄ LiveKit SFU (join tokens signed by the work module)
```

## Where things live

| Path | What |
|---|---|
| `backend/server` | The backend: one process ([why](decisions.md#one-server-process)); `src/main.ts` composes the modules and listens on :4000 (public) and :4001 (modules' own APIs, loopback only); `migrations/<module>/`, `test/<module>/`, `evals/` |
| `backend/server/src/modules/<module>` | A module: its NestJS app (the gateway is plain Express), domain code and `start.ts`; one Postgres schema each (one database): gateway, identity, platform, search, chat, home, work, employee, ai. A lint rule keeps modules from importing each other |
| `backend/packages/{contracts,shared,service-kit,testkit}` | Event envelope, event registry and consumer groups, public API schemas; authz, transactions, outbox, audit, deploy-time features; Nest/event bus/in-memory store/storage (S3 or local disk)/mail kit; test helpers |
| `frontend/web` | Next.js 15 app and BFF (Tailwind v4, tokens per `DESIGN.md`) |
| `frontend/browser-extension` | MV3 extension recording AI-tool use under the company policy |
| `infra/local` | Development Docker Compose (Postgres, optional PgBouncer, SeaweedFS, LiveKit) |
| `infra/production`, `infra/docker` | Production compose (postgres, app, Caddy; profiles `s3`, `meet`, `pgbouncer`), install/backup/restore/upgrade scripts, single Alpine image |
| `tooling/scripts` | `dev-server`, `migrate-all`, `seed-demo`, `new-module`, `test-db`, `events-catalog`, `openapi`, `bundle-backend` |

## Read next

- **[System design](system-design.md)** — goals, quality attributes, containers, request path, authorization, realtime, search, files, meetings, AI gateway and oversight, observability, security, failure modes, deployment, testing.
- **[Why it is built this way](decisions.md)** — AI-integrated first, one workspace, one server process, a schema per module, BFF and gateway, own authentication, Postgres search, Socket.IO, LiveKit, Excalidraw, the audit trail, AI Insights' privacy rules, deploy-time feature flags.
- **[Database](../database/README.md)** — one database, a schema per module, roles, migrations (baselines).
- **[Events](../events/README.md)** — envelope, topics, producers and consumers.
- **Runbooks** — [local development](../runbooks/local-development.md), [operations](../runbooks/operations.md); production install guide [infra/production/README.md](../../infra/production/README.md).
- Product and design: [README](../../README.md), [DESIGN.md](../../DESIGN.md), [TODOS.md](../../TODOS.md), [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Six rules that shape every change

1. **No module reads another module's schema** (its Postgres role cannot). Cross-module data moves over each module's HTTP API (as the caller's principal, handed over in memory) or events (outbox → relay → consumers), never by importing another module's code.
2. **One workspace.** No workspace column, row-level security or workspace id anywhere ([why](decisions.md#one-workspace)); writes that belong together run in `withTransaction()`.
3. **Authorization is `authorize(principal, permission, resource)`** (`backend/packages/shared/src/authz.ts`, called through `assertAllowed`) in the owning module, for users, API keys and AI agents alike.
4. **State changes that others care about go through the outbox**, in the same transaction, with a request id.
5. **AI-integrated first.** A new feature may assume a connected AI; what already works without one (chat, tasks, docs, calendar, time) keeps working, and `DISABLED_FEATURES=ai` removes the AI section. Without a connection, generative endpoints answer `503 ai_not_configured` and AI screens say how to connect one.
6. **Chat and tasks are the product.** Docs, whiteboards, calendar, time and AI can be left out with `DISABLED_FEATURES` ([why](decisions.md#optional-features-at-deploy-time)); the gateway answers 404 for their routes (`DEPLOY_ROUTES` in `backend/server/src/modules/gateway/gateway.ts`) and every screen still makes sense without them.
