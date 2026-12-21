# ADR-0028: An AI-integrated workspace first; features may assume AI

- Status: Accepted (replaces the non-negotiable "every feature works without AI" in `AGENTS.md`; amends
  [ADR-0026](0026-deploy-time-feature-flags.md) for new features)
- Date: 2026-12-21

## Context

Until now every feature had to work without an AI connection: AI surfaces hid when none existed, and each new
feature carried a no-AI path. That rule made Workaio a work app with AI on top, competing with every other work app
on chat and tasks. What companies actually lack is not an AI seat (they already buy ChatGPT or Claude) but the
redesign around it: which steps of the work AI does, who decides, which tasks go to an agent, what the agents did,
and whether the work got faster, better or cheaper. That is the product now: processes designed with AI
(AI › Processes), tasks handed to workflows, the agent map (AI › Map), AI use and its outcomes, and the safety net
for sensitive data.

## Decision

- Workaio is an AI-integrated workspace. A new feature may assume the company has connected an AI (Admin › AI
  connections, or AI on people's computers through AI › Connect) and does not need a path without it.
- What already works without AI keeps doing so (chat, tasks, docs, calendar, time); nobody removes a no-AI path for
  its own sake. The `ai` entry of `DISABLED_FEATURES` stays for deployments that want the plain workspace.
- Screens about AI work (Processes, Map, Workflows, Adoption) show even before an AI is connected, with what is
  missing and the way to connect it, rather than hiding.
- Measurement stays honest: numbers come from the work itself (tasks, runs, recorded AI use), never from
  self-reporting, and comparisons say when there are too few tasks to tell.

## Consequences

- Fewer branches and tests for the no-AI case in new code; reviews no longer ask for one.
- The README, the website and the first-run flow lead with connecting an AI.
- A company that will never connect an AI is no longer the target user; it can still run the workspace with
  `DISABLED_FEATURES=ai`.
