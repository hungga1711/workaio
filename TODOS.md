# Roadmap

Workaio is a self-hosted, single-workspace work app, AI-integrated first: processes redesigned with AI, tasks handed
to agents, and whether that helped, on top of tasks and chat. What has shipped is in [CHANGELOG.md](CHANGELOG.md); this file lists
what is next.

## Release checks

Run on 2026-12-23 against a locally built image, in a compose project of its own: `docker compose up` from empty
volumes, setup through the API, the `seed-demo` command, `backup.sh`, then `restore.sh` into a second project
(sign-in and data intact). The full Playwright suite (109 tests) and the backend suite are green. Still to run:

- `upgrade.sh` from a published image to the next one.
- A real Let's Encrypt certificate, LiveKit meetings and Web Push in the production compose.
- `test/work/import.test.ts` "1000-task import" takes about 35 s on Docker Desktop for Mac, over its 30 s limit.

## Product

- Handover when someone leaves: also move docs, drive, goals, owned-but-unassigned tasks, channels and calendar
  series; member erasure.
- Admin audit for task, doc and message deletions, approval decisions and salary reads; whole-workspace export and
  delete.
- The work calendar still assumes a Saturday–Sunday weekend (`GET employee/holidays` exposes `workWeek`).
- People pickers use the directory's first page (`identity/members/search` exists).
- UI: the full task page (`/app/work/tasks/:id`) keeps the white panel behind the cards.
- Auth: breached-password check, password strength meter, "new device signed in" notice, passkeys.
- Whiteboards: Excalifont, Liberation Sans and the CJK fallback (Xiaolai) are not served (no licence in the font
  files; Xiaolai is 12 MB), so boards made elsewhere in those fonts show the system font; image paste from other
  boards' files; per-board comments; follow a collaborator's view.

## AI Insights

- x.com/i/grok in the extension (it would need host access to all of x.com).
- The data safety net covers AI › Ask; `@AI` in channels, AI on a task and agent runs do not pass through it yet.
- `ActivityController.audience` and `aiAudience` (`ai/audience.ts`) apply the same rule: share one helper.

## Scale

Measured with one workspace at a million rows; paged screens stay fast. Bounded by
design: chat history, my tasks, board columns, the admin audit log, the calendar.

- `GET /chat/channels` runs four correlated subqueries per channel: keep unread and mention counts on
  `channel_members`.
- Lists that render everything: Requests (`OpsView` refreshes per item on "approve selected"), board cards accumulated
  through "show more" without windowing, members admin, doc comments (O(n²) grouping), thread replies, the saved,
  mentions and threads pages, past meetings, drive folders, AI conversations.
- Task peek refreshes the page behind it on every field save.
- `GET /attendance/team` is capped at 500.
- One server per installation: events, caches, rate limits and Socket.IO rooms live in its memory. Scaling out needs a
  shared event bus and a Socket.IO adapter again; the outbox, the consumer groups and the `<MODULE>_URL` indirection
  are kept for that.

## Later

- Native shells around the web app (the PWA covers phones and desktops today), not rewrites:
  - Mobile: Capacitor (iOS, Android) loading the company's own URL, validated against `/api/health`; APNs and FCM
    next to Web Push in the home module; `workspace://` and universal links onto `/app/...` routes; reliable iOS push,
    CallKit ringing, share sheet.
  - Code signing and store distribution need a maintainer decision first (companies may need to sign their own build).
