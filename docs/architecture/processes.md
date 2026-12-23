# Processes

AI › Processes (`/app/ai/processes`) is where a company redesigns its recurring work around AI and sees whether it
helped. Buying ChatGPT or Claude seats changes nothing by itself; this is the loop that does
([why](decisions.md#ai-integrated-first)):

1. **Design.** A process is one recurring job ("Answer a customer ticket", "Launch post", "Fix a reported bug")
   written as steps, each done by AI, by a person with AI, by a person, or an approval, optionally by a named person.
   The steps before the redesign sit beside the new ones. Seven department templates (support, marketing,
   engineering, finance, people, sales, legal) carry both, the words that find their tasks and the workflow template
   that runs their AI part.
2. **Assign.** A task is the process's work when it is said to be (`tasks.process_id`) or when it fits the rules
   (a word of its title, one of its labels, optionally only in some projects). On such a task the Agent card says
   "This looks like …" with who does each step and one button that marks it and hands it to the process's workflow.
3. **Measure.** "Start the new way" sets `live_at`. From then on the tasks of the process finished since are
   compared with as many days before (two weeks to a quarter): tasks done, median days to done and in progress, on
   time, reopened (status back from done), done with AI (an agent run or the company AI's use before it was done),
   tokens and sent-backs per AI task; per person; the latest tasks. Better is faster or more on time without more
   reopened work; fewer than five tasks on either side is "too early to tell".

Every number is read from the work itself; tasks the reader may not open (`canReadTask`) are not counted.

## Code

- `backend/server/src/modules/work/processes.ts`: templates, matching (`belongs`), the figures (`measure`,
  `windows`, `verdict`, all unit tested), reading, editing, the task's process and handing it over.
- `GET/POST /api/work/processes`, `GET/PUT/DELETE /api/work/processes/:id`, `POST /api/work/processes/:id/live`,
  `GET /api/work/processes/templates`, `GET /api/work/tasks/:ref/process`, `POST /api/work/processes/:id/tasks/:ref`.
- Owner or `ai.agent.manage` edits a process; `project.create` creates one; anyone with `task.read` reads.
- `frontend/web/src/components/processes/`: the list and templates, the detail with its editor, the suggestion on a
  task's Agent card (`TaskProcess.tsx`).
- Tests: `processes.test.ts` (unit), `backend/server/test/work/processes.test.ts` (create, permissions, before and
  after from backdated tasks, the task's process and handing over, archive).
