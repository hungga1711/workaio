import {
  BadRequestException,
  ConflictException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  GoneException,
  HttpCode,
  HttpException,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Request } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { getRequestContext, withTransaction, type Principal } from "@workaio/shared";
import { installationResetting, LocalStorage, logger, parse, requirePrincipal, resetInstallation, ServiceCallError, type ServiceClient } from "@workaio/service-kit";
import { IDENTITY, POOL, audit } from "./common.js";
import { exportById, latestExport, requestExport, runPendingExports, workspaceName, type ExportDeps, type ExportJob } from "./workspace-export.js";

export const EXPORTS = Symbol("EXPORTS");
export const RESET = Symbol("RESET");

/** What deleting the workspace needs of the installation: the owner connection and the migrations (start.ts). */
export interface ResetDeps {
  ownerUrl: string;
  migrations: string;
}

/**
 * Every schema of the installation, emptied in this order: sign-in first (everyone is out at once), the workspace
 * row last (until it goes, nobody can run first-run setup).
 */
export const INSTALLATION_SCHEMAS = ["web", "identity", "chat", "work", "home", "employee", "ai", "search", "platform"] as const;
/** The server's own state, not the workspace's: a running server caches its token signing keys. */
const KEPT_TABLES = ["identity.auth_keys"];

/** How long a download link works once handed out; the archive itself stays until `expiresAt`. */
const LINK_SECONDS = 300;

const view = (j: ExportJob | null) =>
  j && {
    id: j.id,
    status: j.status,
    requestedBy: j.requestedBy,
    requestedAt: j.requestedAt,
    finishedAt: j.finishedAt,
    expiresAt: j.expiresAt,
    phase: j.phase,
    done: j.done,
    total: j.total,
    // Storage keys stay here: a part is fetched through its link.
    parts: j.parts.map((p) => ({ n: p.n, name: p.name, size: p.size })),
    error: j.status === "failed" ? j.error : null,
  };

/**
 * Admin › Settings, owner only: take everything out (export) and delete the workspace. Neither is a permission a
 * role can carry: identity says who the owner is, and for the delete checks their password again.
 */
@Controller()
export class WorkspaceDataController {
  constructor(
    @Inject(POOL) private readonly pool: Pool,
    @Inject(IDENTITY) private readonly identity: ServiceClient,
    @Inject(EXPORTS) private readonly exports: ExportDeps | null,
    @Inject(RESET) private readonly reset: ResetDeps | null,
  ) {}

  /** The signed-in owner (never a key acting for them), asked of identity as the caller; with a password, that too. */
  private async owner(req: Request, password?: string): Promise<Principal> {
    const p = requirePrincipal(req);
    if (p.type !== "user") throw new ForbiddenException({ error: "owner_only", message: "only the workspace owner, signed in, can do this" });
    try {
      await this.identity.request("POST", "/workspace/owner/confirm", password === undefined ? {} : { password }, p);
    } catch (e) {
      if (e instanceof ServiceCallError && e.status < 500) throw new HttpException(e.body ?? { error: "owner_only" }, e.status);
      throw e;
    }
    return p;
  }

  private deps(): ExportDeps {
    if (!this.exports) throw new ServiceUnavailableException("export is not available on this server");
    return this.exports;
  }

  @Get("workspace/export")
  async current(@Req() req: Request) {
    await this.owner(req);
    return { export: view(await latestExport(this.pool)), ttlHours: this.deps().ttlHours };
  }

  /** Starts building the archive in the background; the screen polls `GET workspace/export` for progress. */
  @Post("workspace/export")
  @HttpCode(202)
  async start(@Req() req: Request) {
    const p = await this.owner(req);
    const d = this.deps();
    const job = await requestExport(this.pool, p.id);
    if (!job) throw new ConflictException({ error: "export_running", message: "an export is already being prepared" });
    await withTransaction(this.pool, async (c) =>
      audit(c, getRequestContext().actorId, "workspace.export_requested", "workspace", "workspace", { exportId: job.id }, { label: await workspaceName(c) }),
    );
    void runPendingExports(d).catch((err: unknown) => logger.error({ err }, "workspace export runner failed"));
    return { export: view(job), ttlHours: d.ttlHours };
  }

  /** A short-lived link to one part of a finished archive. Every link handed out is in the audit trail. */
  @Post("workspace/export/:id/parts/:n/link")
  @HttpCode(200)
  async link(@Req() req: Request, @Param("id") id: string, @Param("n") n: string) {
    await this.owner(req);
    const d = this.deps();
    const job = await exportById(this.pool, id);
    const part = job?.parts.find((x) => String(x.n) === n);
    if (!job || !part) throw new NotFoundException("no such export");
    if (job.status !== "ready" || !job.expiresAt || job.expiresAt.getTime() < Date.now())
      throw new GoneException({ error: "export_expired", message: "this export is no longer available; prepare a new one" });
    const url = await d.storage.presignGet(part.key, LINK_SECONDS, part.name);
    await withTransaction(this.pool, async (c) =>
      audit(
        c,
        getRequestContext().actorId,
        "workspace.export_downloaded",
        "workspace",
        "workspace",
        { exportId: job.id, part: part.n, bytes: part.size },
        { label: await workspaceName(c) },
      ),
    );
    return { url, expiresInSeconds: LINK_SECONDS };
  }

  /**
   * Deletes the workspace: every module's data, every file, every account, and the installation is back at first-run
   * setup. The owner types the workspace's name and their password. Nothing is left to hold an audit entry, so the
   * record of it is the server's log.
   */
  @Post("workspace/delete")
  @HttpCode(200)
  async remove(@Req() req: Request, @Body() body: unknown) {
    const b = parse(z.object({ name: z.string().max(200), password: z.string().min(1).max(200) }), body);
    const name = (await this.pool.query<{ name: string }>("SELECT name FROM workspace")).rows[0]?.name;
    if (name === undefined) throw new NotFoundException({ error: "not_set_up", message: "this installation has no workspace" });
    // The name first: a wrong name must not cost one of the few password attempts.
    const p = requirePrincipal(req);
    if (p.type !== "user") throw new ForbiddenException({ error: "owner_only", message: "only the workspace owner, signed in, can do this" });
    if (b.name.trim() !== name.trim()) throw new BadRequestException({ error: "name_mismatch", message: "the name typed is not the workspace's name" });
    await this.owner(req, b.password);
    if (!this.reset) throw new ServiceUnavailableException("delete is not available on this server");
    if (installationResetting()) throw new ConflictException({ error: "delete_running", message: "the workspace is already being deleted" });

    const { requestId, origin } = getRequestContext();
    const who = { ownerUserId: p.id, workspace: name, requestId, ip: origin?.ip ?? null };
    logger.warn(who, "WORKSPACE DELETE requested by its owner: all data, files and accounts are being removed");
    const started = Date.now();
    await resetInstallation({ ownerUrl: this.reset.ownerUrl, migrations: this.reset.migrations, schemas: INSTALLATION_SCHEMAS, keep: KEPT_TABLES });
    const files = await this.deleteFiles();
    logger.warn({ ...who, files, ms: Date.now() - started }, "WORKSPACE DELETED: the installation is back at first-run setup");
    return { deleted: true };
  }

  /**
   * Every stored file. A test installation (TEST_FIXTURES=1) shares the development file store unless it was given
   * a folder of its own: there the files stay, so a test of this route can never empty a developer's bucket.
   */
  private async deleteFiles(): Promise<number | null> {
    const storage = this.exports?.storage;
    if (!storage) return null;
    if (process.env.TEST_FIXTURES === "1" && !(storage instanceof LocalStorage && process.env.STORAGE_LOCAL_DIR)) {
      logger.warn("test installation without its own STORAGE_LOCAL_DIR: stored files were not deleted");
      return null;
    }
    try {
      return await storage.deleteAll();
    } catch (err) {
      // The database is already empty: say what is left instead of failing a delete that cannot be undone or retried.
      logger.error({ err }, "WORKSPACE DELETED but some stored files could not be removed: empty the file store by hand");
      return null;
    }
  }
}
