# tooling/

Developer tooling shared by the whole repository. Nothing here ships in the product image except
`scripts/migrate-all.mjs` (bundled by `scripts/bundle-backend.mjs`; the `migrate` command of the container) and the
demo seed (`scripts/seed-demo*.mjs`, copied as files).

| Path | Purpose |
|---|---|
| `scripts/dev-server.mjs` | Runs the backend server (every module in one process, `backend/server`) in watch mode with the root `.env` (`pnpm dev:server`) |
| `scripts/migrate-all.mjs` | Applies each module's migrations to its schema of the `workaio` database, as the owner role (`pnpm migrate`) |
| `scripts/test-db.mjs` | The test installation: creates and migrates the `workaio_test` database (`pnpm test:db`, `--reset`), and empties it (`resetTestDatabase`, before every first-run setup in tests) and runs the server on it at :4100/:4101 with `TEST_FIXTURES=1` (`pnpm test:server`); the server's vitest config uses it |
| `scripts/wait-s3.mjs` | Waits until the local file store takes a write and gives it back (CI runs it before the suites; useful right after `pnpm infra:up`) |
| `scripts/check.mjs` | Everything CI's first job checks, in one command (`pnpm check`) |
| `scripts/bundle-backend.mjs` | Production build of the backend for the image: one esbuild bundle per entry point (the server, the migration runner, the ops tools), plus only the traced files of the external packages (`node tooling/scripts/bundle-backend.mjs <out-dir>`, run by `infra/docker/Dockerfile`) |
| `scripts/seed-demo.mjs` | A demo company in English (five members, two departments, three projects) through the public API (`pnpm seed:demo`; `-- --refresh` moves a seeded company's dates forward to today). The people, projects and story live in `scripts/seed-demo-company.mjs`; `scripts/seed-demo-ai.mjs` adds the eight weeks of AI Insights history straight into the database |
| `scripts/events-catalog.mjs` | Writes `docs/events/catalog.md` from the event registry in `@workaio/contracts` (`pnpm events:catalog`; `--check` in CI) |
| `scripts/openapi.mjs` | Writes `docs/api/openapi.json` from the public API table in `@workaio/contracts` (`pnpm api:openapi`; `--check` in CI) |
| `scripts/release.mjs` | Prepares a release: bumps every manifest and writes the CHANGELOG.md section (run by the release workflow; `--dry-run` previews the notes) |
| `scripts/mcp-stdio.mjs` | stdio ↔ HTTP bridge for MCP clients that can only start a local command ([docs/integrations/mcp.md](../docs/integrations/mcp.md)) |
| `scripts/readme-images.mjs` | The README's pictures (`docs/assets/hero.png`, `docs/assets/readme/*.png`), taken from the live demo |
| `live-demo/` | The live demo: the real web app with recorded sample data, as static files (below) |

Root-level config stays at the root where tools look for it: `eslint.config.mjs`, `.prettierrc.json`,
`.editorconfig`, `.nvmrc`, `pnpm-workspace.yaml`. The backend's shared compiler settings are `backend/tsconfig.base.json`.

## Live demo

`workaio.hungga1711.dev/live-demo`: the real web app with sample data, as static files. No server, database or AI
behind it: visitors look around, and anything that would change data says the demo does not save changes.

| File | What it does |
|---|---|
| `live-demo/fixtures.json` | The mock data: every gateway answer the screens read, recorded from the seeded demo company |
| `live-demo/company.mjs` | The sample company: projects, tasks, meetings, chat, documents. Edit this to change the story |
| `live-demo/company-more.mjs` | The owner's tasks, AI questions with answers, whiteboards, files, agent runs |
| `live-demo/seed-extra.mjs` | After the seed: comments, meetings with minutes, chat by day, dates in the past |
| `live-demo/build.mjs` | Builds the static site from the fixtures. Runs in CI (`.github/workflows/website.yml`); needs only Node |
| `live-demo/preload.cjs` | While building: the clock of the recording, one signed-in person, no Postgres |
| `live-demo/runtime.js` | In the visitor's browser: the bar on top, answers `fetch` from the saved files, refuses writes, keeps links inside the demo |
| `live-demo/record.mjs` | Records `fixtures.json` again (developer machine, when the seed or the screens' reads change) |
| `live-demo/clock.cjs` | While recording at another moment than now: shifts a Node process's clock by `CLOCK_OFFSET_MS` |

```bash
pnpm install
node tooling/live-demo/build.mjs            # → website/out/live-demo (after the website's own build)
npx serve website/out                       # → http://localhost:3000/live-demo
```

The clock stands at the moment of the recording, so dates never go stale. Screens the fixtures lack say so.
English only: the language menu does not switch in the demo.

### Check it

```bash
node tooling/live-demo/build.mjs && node tooling/live-demo/check.mjs   # --only wide | dark | phone
```

Opens every screen in a wide window, in the dark theme and on a phone, and lists what a person would call broken:
JavaScript errors, failed requests, text nobody can read, a page wider than the screen, a raw message key. It is the
quickest way to see what a change to a shared component did to the other screens. Run it after a UI change; it exits 1
when it finds something.

### Record again

On a throwaway database (never one with real data: everything it returns is published), with the local Postgres up:

1. The database: `TEST_DATABASE=workaio_ldrec node tooling/scripts/test-db.mjs` (created with the module roles and
   migrated; `--reset` starts it over).
2. The server on it, on port 4600, started by hand so that `.env` is not read (`cd backend/server && node --import tsx
   src/main.ts`) with: every `<MODULE>_DATABASE_URL`, `OWNER_DATABASE_URL` and `CHAT_SEARCH_DATABASE_URL` on that
   database, `PORT=4600`, `INTERNAL_PORT=4601`, every `<MODULE>_URL=http://localhost:4601/<module>`, `SETUP_TOKEN`,
   `RATE_USER_PER_MIN=100000`, and `STORAGE_DRIVER=local` with a `STORAGE_LOCAL_DIR` of its own.
3. Setup: `POST /api/signup` for Alex Morgan (`admin@example.com`) of Sunrise Software, `timezone: "UTC"`, with the
   setup token. The password must pass the password rule (not a common one).
4. The seed, with `GATEWAY_URL=http://localhost:4600`, `SEED_DATABASE_URL` (the owner role on that database),
   `SEED_OWNER_EMAIL`, `SEED_OWNER_PASSWORD`, `SEED_PASSWORD` (the members') and `SEED_STATE_FILE` somewhere else
   (otherwise it rewrites `.seed-demo.json`):
   `SEED_COMPANY=tooling/live-demo/company.mjs SEED_CURRENCY=EUR node tooling/scripts/seed-demo.mjs`, then
   `node tooling/live-demo/seed-extra.mjs`. Task codes follow the order of the lists, so T-004 is the same task on
   every run. Seed after 10:00 UTC, when everyone has clocked in; a Monday reads best.
5. A plain `NEXT_DIST_DIR=.next-ldrec next build` in `frontend/web` (then `git checkout -- frontend/web/tsconfig.json`).
6. `node tooling/live-demo/record.mjs` (about 20 minutes) with `WEB_DATABASE_URL` on that database and the same
   `SEED_OWNER_EMAIL` and `SEED_OWNER_PASSWORD`. Home greets by the hour of the moment it ends: before 11:00 UTC for
   "Good morning".
7. Stop the server, drop the database, delete `frontend/web/.next-ldrec`. Build and check the demo, and read the diff
   before committing: nothing from the machine it was recorded on belongs in it.

#### At another moment than now

The recording shows the moment it was made, so one made in the evening or on a holiday shows that. To record a Monday
morning at any hour, run everything on one shifted clock, `CLOCK_OFFSET_MS` milliseconds from the real one (negative:
back; whole seconds), chosen so that the seed starts just after 10:00 UTC:

- Postgres: a throwaway server of its own under libfaketime, since `now()` is in most queries and the local one's
  clock cannot move. An image `FROM postgres:16.4-alpine` with `RUN apk add --no-cache libfaketime`, then
  `docker run -d --name workaio-ldrec-pg --user postgres -p 127.0.0.1:5440:5432 --tmpfs
  /var/lib/postgresql/data:uid=70,gid=70,mode=700 --tmpfs /var/run/postgresql:uid=70,gid=70 -e POSTGRES_PASSWORD=postgres
  -e POSTGRES_DB=workaio -e LD_PRELOAD=/usr/lib/faketime/libfaketime.so.1 -e FAKETIME=<offset in seconds> -e
  FAKETIME_DONT_FAKE_MONOTONIC=1 -v "$PWD/infra/local/postgres/init.sql:/docker-entrypoint-initdb.d/00-init.sql:ro"
  <image>` (`--user postgres`: libfaketime fails when the entrypoint changes user). Step 1 on it:
  `TEST_DATABASE_HOST=localhost:5440 PG_ADMIN_URL=postgres://postgres:postgres@localhost:5440/postgres`, and every
  database URL of steps 2, 4 and 6 on port 5440. Check with `select now()`.
- The server and both seed scripts: `node --require tooling/live-demo/clock.cjs …` with `CLOCK_OFFSET_MS` set (the
  server: `node --require ../../tooling/live-demo/clock.cjs --import tsx src/main.ts`).
- `record.mjs` with `CLOCK_OFFSET_MS` set: it shifts its browser, its web app and `recordedAt` itself.

Afterwards `docker rm -f workaio-ldrec-pg` instead of dropping the database.

A question to the AI is answered in the browser when the owner asked a similar one in `company-more.mjs` (the app's own
suggestions are all there); any other says that the demo has no AI. The build lists links to pages it did not build.
