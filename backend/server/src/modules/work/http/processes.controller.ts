import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Req } from "@nestjs/common";
import { assertAllowed, parse, requirePrincipal } from "@workspace/service-kit";
import { withTransaction } from "@workspace/shared";
import type { Request } from "express";
import { z } from "zod";
import {
  applyProcess,
  archiveProcess,
  createProcess,
  KEY_MAX,
  listProcesses,
  oneProcess,
  processForTask,
  PROCESS_LIMITS,
  PROCESS_TEMPLATES,
  setLive,
  updateProcess,
  WHO,
} from "../processes.js";
import { resolveRef } from "../ref.js";
import { WorkControllerBase } from "./base.controller.js";
import { guard } from "./common.js";

const step = z.object({
  // Cut, not refused: a key is the server's own and comes back with every save.
  key: z
    .string()
    .trim()
    .max(200)
    .default("")
    .transform((k) => k.slice(0, KEY_MAX)),
  title: z.string().trim().min(1).max(PROCESS_LIMITS.title),
  who: z.enum(WHO),
  personId: z.string().max(40).optional(),
  note: z.string().max(PROCESS_LIMITS.note).optional(),
});
const match = z.object({
  labels: z.array(z.string().max(60)).max(PROCESS_LIMITS.labels).default([]),
  words: z.array(z.string().max(60)).max(PROCESS_LIMITS.words).default([]),
  projectIds: z.array(z.string().max(40)).max(PROCESS_LIMITS.projects).default([]),
});
const body = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(1000).optional(),
  departmentId: z.string().max(40).nullable().optional(),
  steps: z.array(step).min(1).max(PROCESS_LIMITS.steps),
  beforeSteps: z.array(step).max(PROCESS_LIMITS.steps).nullable().optional(),
  workflowId: z.string().max(40).nullable().optional(),
  match: match.optional(),
  template: z.string().max(40).nullable().optional(),
});

/** AI › Processes (processes.ts): a department's recurring work redesigned with AI, and what it changed. */
@Controller()
export class ProcessesController extends WorkControllerBase {
  @Get("processes")
  async list(@Req() req: Request) {
    const p = requirePrincipal(req);
    assertAllowed(p, "task.read");
    return withTransaction(this.pool, (c) => listProcesses(c, p));
  }

  @Get("processes/templates")
  templates(@Req() req: Request) {
    assertAllowed(requirePrincipal(req), "task.read");
    return { templates: PROCESS_TEMPLATES };
  }

  @Post("processes")
  async create(@Req() req: Request, @Body() b: unknown) {
    const p = requirePrincipal(req);
    const input = parse(body, b);
    return guard(() => withTransaction(this.pool, (c) => createProcess(c, p, input)));
  }

  @Get("processes/:id")
  async one(@Req() req: Request, @Param("id") id: string) {
    const p = requirePrincipal(req);
    assertAllowed(p, "task.read");
    return guard(() => withTransaction(this.pool, (c) => oneProcess(c, p, id)));
  }

  @Put("processes/:id")
  async update(@Req() req: Request, @Param("id") id: string, @Body() b: unknown) {
    const p = requirePrincipal(req);
    const input = parse(body.partial(), b);
    return guard(() => withTransaction(this.pool, (c) => updateProcess(c, p, id, input)));
  }

  @Post("processes/:id/live")
  async live(@Req() req: Request, @Param("id") id: string, @Body() b: unknown) {
    const p = requirePrincipal(req);
    const { live } = parse(z.object({ live: z.boolean() }), b ?? {});
    return guard(() => withTransaction(this.pool, (c) => setLive(c, p, id, live)));
  }

  @Delete("processes/:id")
  @HttpCode(204)
  async remove(@Req() req: Request, @Param("id") id: string) {
    const p = requirePrincipal(req);
    await guard(() => withTransaction(this.pool, (c) => archiveProcess(c, p, id)));
  }

  @Get("tasks/:ref/process")
  async forTask(@Req() req: Request, @Param("ref") ref: string) {
    const p = requirePrincipal(req);
    assertAllowed(p, "task.read");
    return guard(() => withTransaction(this.pool, async (c) => processForTask(c, p, await resolveRef(c, "task", ref))));
  }

  @Post("processes/:id/tasks/:ref")
  async apply(@Req() req: Request, @Param("id") id: string, @Param("ref") ref: string) {
    const p = requirePrincipal(req);
    return guard(() => withTransaction(this.pool, async (c) => applyProcess(c, p, id, await resolveRef(c, "task", ref))));
  }
}
