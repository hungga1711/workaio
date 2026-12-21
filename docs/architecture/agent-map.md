# Agent map

AI › Map (`/app/ai/map`) draws the agent work in the workspace as a tree, the way a deployment tool draws an
application and its resources: who and what worked on a piece of work, in what state, for how long, and what was
asked and answered on the way.

```
workspace ─┬─ project ─┬─ task ─┬─ subtask
           │           │        ├─ task it waits on (a dashed "waits on" line is drawn over the tree)
           │           │        ├─ linked work (a pull request, an issue)
           │           │        └─ agent run ─┬─ step ── question round
           │           │                      └─ step
           └─ no project ─ task …
```

## Three roots

| URL | Root | What is under it |
|---|---|---|
| `/app/ai/map?days=30` | the workspace | projects (and "no project"), the tasks agents worked on in the window (7, 30 or 90 days, plus any run still active), their latest runs |
| `/app/ai/map?project=P-001` | a project | its tasks with agent work first, then its other open tasks; their latest runs |
| `/app/ai/map?task=T-042` | a task | its subtasks, the tasks it waits on and that wait on it, its linked work, its last 20 runs with every step and question round |

A task on a workspace or project map opens in place with **+** (the browser asks for its task map and merges it), so
the whole tree never has to be read at once. At most 80 tasks per map, the most recently active kept; five runs per task.

## What travels

`GET /api/work/agent-map` (`backend/server/src/modules/work/agent-map.ts`) sends the shape and the states only:
titles, people, states, times (work time and time waiting for people, per step and per run), tokens, counts. What a step
was given and gave back, its activity and the answers to its questions are read when a card is opened, through the
run's own endpoints (`GET /api/work/runs/:id`, `/runs/:id/activity`, `/runs/:id/questions`), so the drawer shows
exactly what the task's pipeline shows.

Every task passes the same rule as a task read (`canReadTask`): a task the reader may not open is left out, and so
are its runs and the edges to it.

## The page

`frontend/web/src/components/agent-map/`: `model.ts` (types, the left-to-right tidy-tree layout, merging a task's map,
connectors; unit tested), `AgentMapView.tsx` (pan with drag or scroll, zoom with ctrl/⌘ + scroll or the buttons, find,
collapse, a live refresh every 10 seconds while an agent works or waits), `NodeDetail.tsx` (the drawer, loaded on
demand: a run's full log, a step's log, live activity, questions and answers and times). No graph library: the cards
are HTML, the connectors one SVG.

Entry points: the AI tabs, "See on map" on a task's Agent card; on the map, a task's or project's card opens its own map.

Tests: `backend/server/src/modules/work/agent-map.test.ts` (step times), `backend/server/test/work/agent-map.test.ts`
(the three roots, permissions), `frontend/web/src/components/agent-map/model.test.ts` (layout).
