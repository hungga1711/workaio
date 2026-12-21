# Agent map

A task's agent map (`/app/work/tasks/T-042/map`, "See on map" on the task's Agent card) draws everything that worked
on the task as a tree, the way a deployment tool draws an application and its resources: who and what, in what state,
for how long, and what was asked and answered on the way.

```
task ─┬─ subtask (+ Open: its own runs and steps, in place)
      ├─ task it waits on (a dashed "waits on" line is drawn over the tree)
      ├─ linked work (a pull request, an issue)
      └─ agent run ─┬─ step ── question round
                    └─ step
```

The task's last 20 runs come with every step and question round; each subtask's last five runs without their steps
(+ Open merges the subtask's own map). At most 60 subtasks.

## What travels

`GET /api/work/tasks/:ref/agent-map` (`backend/server/src/modules/work/agent-map.ts`) sends the shape and the states
only: titles, people, states, times (work time and time waiting for people, per step and per run), tokens, counts.
What a step was given and gave back, its activity and the answers to its questions are read when a card is opened,
through the run's own endpoints (`GET /api/work/runs/:id`, `/runs/:id/activity`, `/runs/:id/questions`), so the
drawer shows exactly what the task's pipeline shows.

Every task passes the same rule as a task read (`canReadTask`): a task the reader may not open is left out, and so
are its runs and the edges to it.

## The page

`frontend/web/src/components/agent-map/`: `model.ts` (types, the left-to-right tidy-tree layout, merging a subtask's
map, connectors; unit tested), `AgentMapView.tsx` (pan with drag or scroll, zoom with ctrl/⌘ + scroll or the buttons,
find, collapse, a live refresh every 10 seconds while an agent works or waits), `NodeDetail.tsx` (the drawer, loaded on
demand: a run's full log, a step's log, live activity, questions and answers and times). No graph library: the cards
are HTML, the connectors one SVG.

Tests: `backend/server/src/modules/work/agent-map.test.ts` (step times), `backend/server/test/work/agent-map.test.ts`
(the tree, permissions), `frontend/web/src/components/agent-map/model.test.ts` (layout).
