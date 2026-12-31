# Changelog

All notable changes to Workaio. Versions follow [Semantic Versioning](https://semver.org/): a major version may change the API, and
every release ships the migrations from the previous one.

Each release's section is written by the release workflow from `## [Unreleased]` below and the commits since the
previous release. Add anything an operator must do by hand before upgrading under `## [Unreleased]`.

## [Unreleased]

## [2.0.0] - 2026-12-31

### Before you upgrade

- **Names.** A new installation's compose project and database are `workaio` (they were `workspace-prod` and
  `workspace`). An existing installation keeps its names: `install.sh`, `upgrade.sh` and `backup.sh` find its volumes
  and write `COMPOSE_PROJECT_NAME=workspace-prod` and `PG_DATABASE=workspace` into `.env`. If you run `docker compose`
  by hand with the new `docker-compose.yml`, add those two lines to `.env` first, or compose starts a new, empty
  project next to your data. The image setting is `WORKAIO_IMAGE` (`WORKSPACE_IMAGE` is still read).
- **Local development.** The compose project is `workaio-dev` and the databases are `workaio` and `workaio_test`:
  `pnpm infra:up && pnpm migrate` starts on new volumes (the old ones, `workspace_*`, are left alone). Packages are
  `@workaio/*`.

- **Languages.** The app is in English and Vietnamese. Someone whose language was Chinese or Spanish reads English
  after the upgrade and can pick again in their settings.
- **Passwords.** New passwords are checked against a built-in list of common ones (no network needed), including a
  password an admin types for a new account. `PASSWORD_BREACH_CHECK=hibp` adds a look-up at Have I Been Pwned (only
  the first five characters of a hash leave the server); it is off unless set.
- **Passkeys** are bound to the host in `APP_URL`: changing it later makes people register their passkeys again.
  Resetting a member's password or two-step sign-in, deactivating them, or a password reset by link removes their
  passkeys (they add them again after signing in with the password); adding a passkey asks for the current password.
- **Whiteboard fonts.** The hand-drawn and other Latin fonts of the editor (Excalifont, Virgil, Nunito, Lilita One,
  Cascadia Code, Comic Shanns) are served with the app. Its Chinese handwriting font (Xiaolai) is not: Chinese,
  Japanese and Korean text on a board draws in the reader's system font.
- **AI on sensitive data.** The safety net of AI › Ask now covers every call to the company's AI (`@AI`, AI on a
  task, documents, meetings, workflow steps). With the policy on "block", a workflow step whose instruction holds
  sensitive data stops and reads as "Blocked by safety rule"; the person who started the run and the assignee are
  notified with the reason and a link to the run, and "Run again" continues from that step. The AI's answers are
  checked too: under "redact" and "block" sensitive data in an answer (and in what the AI passes to a tool) is
  masked, streamed answers included; under "warn" the person is told. Of an image attached to a question the file
  name and the text stored in the file are checked, never what the picture shows: under "redact" and "block" the
  person is told the image went unread, and that is recorded.

### Fixed

- Lists no longer stop at a row count without saying so. Browsed lists and the ones a reader needs whole are paged
  end to end (`limit`, `cursor`, `nextCursor`): channels to join and archived channels (with a search over all of
  them), a channel's files, scheduled messages, reminders, the admin's sign-in log, the access review and its export,
  connected AI apps and personal keys, Drive search, "shared with me" and the bin, pages (also by label), the
  decision log, "my team's work". The task lists in Work (mine, handed out, my team, a project's list) now show every
  task, not the first page; a project's CSV export holds all of its tasks, not the first 200; the calendar feed holds
  every meeting. Lists that are a window by design say so in the answer (`truncated`) and on screen ("Showing the
  latest 100"): notifications, recent files, a calendar range, a project's reviews, the workflow page, the AI lists.
  The full list of endpoints is in [docs/api/README.md](docs/api/README.md#calling-it).
- A question to the AI with thousands of spaces in it could keep the server busy for over a minute, for everyone; the
  sensitive-data check was as slow on very long texts. Both now take milliseconds.
- Sharing, moving or renaming a Drive folder with more than 500 files left the rest with their old readers in search
  and AI answers; the same for more than 200 files attached to one thing. Every file is updated now.
- Company keywords past the 500th were ignored by the safety net. All are used; a list holds at most 2,000.
- A workflow run that fails tells the person who started it and the assignee, whatever the reason (it did so only when
  a safety rule stopped it).
- With the yearly leave grant on, people can ask in December for days in January; the profile no longer takes next
  year's pending days off this year's balance.
- `restore.sh` replaced the generated secrets before it noticed that the database already held data: run by mistake on a
  live installation it refused, but left that installation unable to open its own database. It looks first now.
- Checking out right after checking in failed when the database's clock was a moment behind the app's.
- A task list read a page at a time started over when a page ended on a task without a due date.

### Removed

- AI › Progress (Home and Ask answer it), the "AI Insights only" mode, the desktop app, the public demo mode
  (`DEMO_MODE`), the one-click templates and the load-test scripts.
- Chinese and Spanish (the app, the browser extension, the notices and the READMEs).

### Added

- AI › Processes measured before and after; Việc › My team; the data safety net in AI › Ask; the image's `seed-demo`
  command (a sample company on a fresh installation).
- Sign-in: passkeys, a password strength meter, a notice when an account signs in from a new device.
- Admin: hand over everything a leaver holds (tasks, docs, drive, goals, channels, meetings) per kind; erase a former
  member's personal data; export the whole workspace as an archive; delete the workspace. The activity log also
  records own-message deletions in channels, workflow steps sent back and who viewed whose salary.
- The company's work week (not only Monday–Friday) in calendars, leave, recurring tasks and what the AI plans.
- Whiteboards: comments pinned to the canvas (their author can edit them; the others see "edited" at once), following
  a collaborator's view, images pasted from other boards (copied only when the stored bytes match the image's hash).
- Grok on x.com in the browser extension, behind a permission people grant in its options. Best effort: when X's
  page is not what the extension expects, the notice on the page says so instead of claiming it is checked.
- Long lists load in pages (requests, members, threads, saved, mentions, past meetings, drive, AI conversations, the
  monthly attendance report, leave balances and requests, attendance corrections); long board columns draw only what
  is on screen; people pickers search the whole directory (the dialogs of Admin › Members too, which no longer load
  every member when opened).

### Changed

- API: `GET employee/attendance/report`, `attendance/summary`, `attendance/corrections`, `leave/balances`,
  `leave/requests` and `leave/out` no longer stop at a fixed number of rows. Each takes `limit` and `cursor` and
  answers `nextCursor` (null on the last page); a client that needs everyone reads until it is null. The attendance
  CSV export and the assistant's attendance and who-is-off answers do.
- Handing a leaver's work over to someone who is deactivated or deleted is refused (`recipient_inactive`), in work,
  chat and the employee directory; the dialog says who and stays open.

### Fixed

- Inviting a member (or asking for a password reset) on a server without email no longer writes an error with a stack
  to the log: it is one info line, and the admin still gets the activation link to hand over.

### Commits

**Agent map**

- every agent's work as a tree under AI › Map (#45)

**AI questions**

- department patterns match in one way only; the trigger loop test names a refusal (#53)

**CI**

- no apt-get when the cached browser opens (#48)

**CI in minutes**

- no suite run twice, smaller parts, image built next to the tests (#49)

**Processes**

- redesign recurring work with AI, assign it, measure before and after (#46)

**Production Postgres init**

- the second block connects to PG_DATABASE (#47)

**Other**

- Tour video and releases say Workaio (#44)
- Presence dot that fits the avatar; hero shows the agent map and its log (#50)
- Keep English and Vietnamese only, trim files, finish the open work list (#51)
- Fix slow AI question parsing, restore safety and silent list cuts; leave for next year (#52)

## [1.1.1] - 2026-12-17

### Commits

**Other**

- Rename the product to Workaio (#43)

## [1.1.0] - 2026-11-27

### Commits

**Live demo at /live-demo**

- the web app with sample data, as static files (#42)

## [1.0.3] - 2026-11-20

### Commits

**README**

- step 4, connect an AI in AI › Connect (#39)
- the product image leads, instead of the AI adoption screenshot (#41)

**Task page and Ask**

- no reload after answers or a run's comment; agent card buttons; history rail (#40)

## [1.0.2] - 2026-11-20

### Commits

**Other**

- AI › Connect: step-by-step install for the extension (#38)

## [1.0.1] - 2026-11-20

### Commits

**Extension**

- Workspace logo, and the connection code points to AI › Connect (#37)

**Image**

- the web app's CSS and JS load again; install.sh asks for another port when one is taken (#33)

**Jobs**

- a tick waiting for its lock when stop() is called no longer runs the job afterwards (#34)

**Production**

- the host ports are WEB_HOST_PORT / API_HOST_PORT, so choosing one no longer moves the app inside its container (#35)

**Production install**

- Postgres init no longer fails on a non-executable init.sh; install.sh shows each container (#29)
- a deleted .env no longer locks the app out of its database; the summary says what to open and where everything is (#30)
- curl | sh prints the setup address and summary again (#31)

**Setup**

- a new workspace starts with #general and one welcome message, no sample content (#36)

**Whiteboard**

- "Saved" goes away while a change waits for its save, so a reload on "Saved" keeps it (#32)

## [1.0.0] - 2026-11-20

First public release: a self-hosted work app for one company, with tasks, chat and the company's own AI.

- **Tasks and projects:** board, list and timeline views, subtasks, dependencies, recurring tasks, templates, bulk
  edits with undo, project pace instead of a percentage, goals with key results.
- **Chat and meetings:** channels, threads, task references, meetings with agenda, minutes and action items, optional
  video meetings (LiveKit).
- **Requests and time:** leave, purchases, payments and trips with approval; clock in and out; holidays, annual leave,
  currency and work week by country.
- **Docs and whiteboards** with live co-editing.
- **Company AI (optional):** any vendor API key, an OpenAI-compatible server or a model on a person's own computer.
  Ask about tasks, people and leave; create and change tasks after a confirmation; summarize channels; read web
  pages; make and edit Word, Excel and PowerPoint files; `@AI` in chat and on tasks.
- **Agent workflows:** multi-step runs on a task with AI steps, checks, approvals and a sandboxed runner.
- **AI Insights (optional, off by default):** what people use ChatGPT, Claude, Gemini and Copilot for, sensitive data
  caught before it is sent, and whether tasks done with AI finish faster, through a browser extension with a notice.
- **Integrations:** MCP server for AI agents, OpenAPI 3.1, webhooks, importers (Jira, Trello, Asana, ClickUp, Notion,
  CSV), task sync, GitHub, GitLab and Figma on tasks.
- **Administration:** setup checklist, roles in plain language, audit log, backups, upgrades with roll-back, features
  that can be left out (`DISABLED_FEATURES`).
- English, Tiếng Việt, 中文 and Español; web, desktop (Tauri) and a browser extension.
