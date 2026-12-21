import { Controller, Get, Query, Req } from "@nestjs/common";
import { assertAllowed, parse, requirePrincipal } from "@workspace/service-kit";
import { withTransaction } from "@workspace/shared";
import type { Request } from "express";
import { z } from "zod";
import { MAP_WINDOWS, scopeMap, taskMap } from "../agent-map.js";
import { resolveRef } from "../ref.js";
import { WorkControllerBase } from "./base.controller.js";
import { guard } from "./common.js";

const query = z.object({
  task: z.string().trim().min(1).max(64).optional(),
  project: z.string().trim().min(1).max(64).optional(),
  days: z.coerce
    .number()
    .int()
    .refine((d) => (MAP_WINDOWS as readonly number[]).includes(d))
    .default(30),
});

/** AI › Map (agent-map.ts): the workspace's, a project's or a task's agent work as a tree of nodes and edges. */
@Controller()
export class AgentMapController extends WorkControllerBase {
  @Get("agent-map")
  async map(@Req() req: Request, @Query() q: unknown) {
    const p = requirePrincipal(req);
    assertAllowed(p, "task.read");
    const b = parse(query, q ?? {});
    return guard(() =>
      withTransaction(this.pool, async (c) => {
        if (b.task) return taskMap(c, p, await resolveRef(c, "task", b.task));
        if (b.project) return scopeMap(c, p, { projectId: await resolveRef(c, "project", b.project), days: b.days });
        return scopeMap(c, p, { days: b.days });
      }),
    );
  }
}
