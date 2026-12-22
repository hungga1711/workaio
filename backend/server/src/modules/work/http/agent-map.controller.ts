import { Controller, Get, Param, Req } from "@nestjs/common";
import { assertAllowed, requirePrincipal } from "@workspace/service-kit";
import { withTransaction } from "@workspace/shared";
import type { Request } from "express";
import { taskMap } from "../agent-map.js";
import { resolveRef } from "../ref.js";
import { WorkControllerBase } from "./base.controller.js";
import { guard } from "./common.js";

/** A task's agent map (agent-map.ts): its subtasks, dependencies, linked work, runs, steps and questions as a tree. */
@Controller()
export class AgentMapController extends WorkControllerBase {
  @Get("tasks/:ref/agent-map")
  async map(@Req() req: Request, @Param("ref") ref: string) {
    const p = requirePrincipal(req);
    assertAllowed(p, "task.read");
    return guard(() => withTransaction(this.pool, async (c) => taskMap(c, p, await resolveRef(c, "task", ref))));
  }
}
