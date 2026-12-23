# Why it is built this way

The decisions that shape the code today, one section each, with what was tried before when that explains the code.
Comments in the code and in applied migrations still cite the old record numbers (`ADR 0021`); each section lists the
numbers it replaces. When a decision changes, rewrite its section in the same pull request as the code.

## AI-integrated first

Replaces ADR 0006 and 0028.

Companies already buy ChatGPT or Claude seats; what they lack is the redesign around them: which steps of the work AI
does, who decides, which tasks go to an agent, and whether the work got faster. That is the product: processes
designed with AI (AI › Processes), tasks handed to workflows, the agent map, AI use and its outcomes, and the safety
net for sensitive data.

- A new feature may assume the company has connected an AI (Admin › AI connections, or a computer through
  AI › Connect) and needs no path without one.
- What already works without AI keeps doing so: chat, tasks, docs, calendar, time. `DISABLED_FEATURES=ai` still gives
  the plain workspace.
- The AI is the company's choice (an API key, an OpenAI-compatible server, a model on its own server or on a
  person's computer), reached through the ai module's gateway, which meters every call (`meteredGenerate`).
- Screens about AI work (Processes, Workflows, AI adoption) show before an AI is connected, saying what is missing.
- Numbers come from the work itself (tasks, runs, recorded AI use), never from self-reporting, and comparisons say
  when there are too few tasks to tell.

## One workspace

Replaces ADR 0001 (the row-level security part), 0005 and 0023.

One installation is one company. There is no workspace column, no row-level security and no workspace selector
anywhere; the gateway resolves the installation's one workspace itself and clients never name one. A second company
is a second installation. Tables that hold one row for the installation say so in their migration.

## One server process

Replaces ADR 0002, 0012, 0016, 0017 and 0021.

Every module runs in one Node.js process (`backend/server/src/main.ts`) behind Caddy, in one `app` container with the
web app. There is no message broker and no cache server: events go through each module's transactional outbox and
are delivered to the consuming modules in the same process; short-lived state (principal caches, rate limits,
revocations, Socket.IO rooms) lives in memory. A restart loses only that state. Earlier designs (a database per
service, Debezium and Kafka, then Valkey Streams, then four services) were dropped as too heavy for one company on
one server. The image is Alpine with the server bundled by esbuild.

## One database, a schema per module

Replaces ADR 0001 (the database part) and 0015.

One Postgres database; each module has its own schema and role, and its role cannot read another module's schema.
Cross-module data moves over the module's HTTP API (as the caller, handed over in memory) or over events, and a lint
rule stops modules from importing each other's code. Migrations are forward-only SQL files per module.

## Web app as BFF, gateway in the server

Replaces ADR 0003.

The Next.js app (`frontend/web`) is the backend for the browser: it keeps access and refresh tokens in Postgres
sessions and gives the browser only an opaque httpOnly cookie. The gateway module verifies the token or API key,
resolves the principal and forwards to the module with a short-lived signed internal token
(`backend/packages/service-kit/src/internal-token.ts`). Each module re-verifies it and authorizes with
`authorize(principal, permission, resource)`.

## Own authentication

Replaces ADR 0004 and 0014.

The identity module signs people in itself: bcrypt passwords, short EdDSA access tokens, rotating refresh tokens,
TOTP two-step and recovery codes. Keycloak was used first and removed: one more server to run, for features a
single company does not need.

## Scopes: team from the project, department from the org chart

Replaces ADR 0018.

A project has a team and its tasks carry that team, so the Manager role acts on its teams' work. Departments are
mirrored into identity from the employee module's events, so department-scoped grants need no extra call.

## Search in Postgres

Replaces ADR 0013.

The search module projects domain events into a `search` schema (full-text, `unaccent`, `pg_trgm` for typos) and
cuts long texts into passages for AI retrieval. It is rebuildable from the owning schemas. Elasticsearch would be a
second store to run for no gain at one company's size.

## Realtime with Socket.IO

Replaces ADR 0008.

The chat module hosts Socket.IO with the in-memory adapter (one process holds every connection). Clients connect
with a one-time ticket from the gateway. Document and whiteboard co-editing relay Yjs updates the same way.

## Meetings with LiveKit

Replaces ADR 0009.

Video goes browser ⇄ LiveKit SFU, never through the server. The work module keeps rooms and the guest lobby and signs
short-lived join tokens. LiveKit is optional (`COMPOSE_PROFILES=meet`).

## Whiteboards with Excalidraw

Replaces ADR 0024.

Boards are Excalidraw scenes stored as element JSON, merged per element on save, edited live through the same Yjs
relay as documents. The editor loads only on its own route.

## AI use linked to the work

Replaces ADR 0011.

An AI call made on a task, document, meeting or channel carries that subject; the ai module emits
`ai.usage.recorded.v1` and the work module records which tasks AI helped with (`task_ai_assists`). This is what lets
Processes and AI adoption compare work done with AI against the rest.

## AI Insights: consent, and nobody reads prompts

Replaces ADR 0007, 0020 and 0027.

- Off by default. Nothing is recorded until an admin turns it on and each person connects the browser extension with
  their own code; every recorded page shows a notice, and recording happens only when the person presses send.
- No screenshots, keystrokes, idle timers or browsing history: the extension runs only on listed AI chat sites.
- People see everything recorded about themselves in Me › AI, can export it and ask for it to be deleted.
- Nobody but the person reads their prompts. Managers and admins see the tool, the topic, counts, sensitive-data
  kinds and, under the `summary` policy, one line the AI wrote; never a prompt or a title.

## One audit trail

Replaces ADR 0025.

`platform.audit_trail` is one append-only table built mostly from domain events (`platform/audit/mapping.ts`, one
case per event type with its privacy rule) plus direct entries for reads that matter (exports, downloads). It never
holds private content: no message text, no prompt.

## Logs, not tracing; SMTP only

Replaces ADR 0022.

No OpenTelemetry. The server writes pino JSON logs with request ids, carried through events and returned in every
error; Admin › Activity log, `/health` and the dead-letter list cover the rest. Email is SMTP everywhere; without
`SMTP_URL` nothing is sent and invitations hand back a link. Tests write emails to files (`MAIL_OUTBOX_DIR`).

## Optional features at deploy time

Replaces ADR 0026.

`DISABLED_FEATURES=docs,whiteboards,calendar,time,ai`, read when the server starts, leaves features out of an
installation; the same image serves every combination. Chat and tasks have no flag. The list and its parser live in
`backend/packages/shared/src/deploy-features.ts`; the gateway answers 404 for a left-out feature's routes
(`DEPLOY_ROUTES` in `backend/server/src/modules/gateway/gateway.ts`) and every screen still makes sense without it.

## MIT licence

Replaces ADR 0010 and 0019.

Workaio is MIT: use it, change it, sell it, host it for others. It was briefly under the Elastic License 2.0.
