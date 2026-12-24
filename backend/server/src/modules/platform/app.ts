import "reflect-metadata";
import { MiddlewareConsumer, Module, NestModule, type INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import pg from "pg";
import { DATA_EXPORT_PERMISSION, envInt, moduleUrl, env, principalMiddleware, ErrorFilter, ServiceClient, storageFromEnv, type ModuleName } from "@workaio/service-kit";
import { IDENTITY, POOL } from "./common.js";
import { PlatformController } from "./platform.controller.js";
import { AttentionController } from "./attention.js";
import { WebhooksController, type WebhookOptions } from "./webhooks.js";
import { LogoController } from "./logo.js";
import { AuditController } from "./audit/audit.controller.js";
import { ClientErrorsController } from "./client-errors.js";
import { EXPORTS, RESET, WorkspaceDataController, type ResetDeps } from "./workspace-data.controller.js";
import type { ExportDeps } from "./workspace-export.js";

export interface PlatformDeps {
  pool: pg.Pool;
  identity: ServiceClient;
  internalSecret: string;
  webhooks?: WebhookOptions;
  /** The whole-workspace export (workspace-export.ts); absent in tests that do not need it. */
  exports?: ExportDeps;
  /** Deleting the workspace (start.ts gives the owner connection and the migrations). */
  reset?: ResetDeps;
}

export async function createPlatformApp(deps: PlatformDeps): Promise<INestApplication> {
  // `/logo`: the workspace logo is shown on the sign-in page, before anyone has a principal.
  const Principal = principalMiddleware(deps.internalSecret, ["/health", "/setup", "/logo"]);
  @Module({
    controllers: [AttentionController, WebhooksController, WorkspaceDataController, PlatformController, LogoController, AuditController, ClientErrorsController],
    providers: [
      { provide: POOL, useValue: deps.pool },
      { provide: IDENTITY, useValue: deps.identity },
      { provide: "WEBHOOK_OPTIONS", useValue: deps.webhooks ?? { allowPrivate: false } },
      { provide: EXPORTS, useValue: deps.exports ?? null },
      { provide: RESET, useValue: deps.reset ?? null },
    ],
  })
  class PlatformModule implements NestModule {
    configure(consumer: MiddlewareConsumer) {
      consumer.apply(Principal).forRoutes("*");
    }
  }
  const app = await NestFactory.create<NestExpressApplication>(PlatformModule, { logger: ["error", "warn"] });
  // A logo upload is up to 256 KB of image as base64 (about 350 KB of JSON), over Nest's 100 KB default.
  app.useBodyParser("json", { limit: "1mb" });
  app.useGlobalFilters(new ErrorFilter());
  return app;
}

export function depsFromEnv(): PlatformDeps {
  const secret = env("INTERNAL_TOKEN_SECRET", "dev-internal-secret-change-me-32bytes!");
  const pool = new pg.Pool({ connectionString: env("PLATFORM_DATABASE_URL", "postgres://workspace_platform:app_pw@localhost:5432/workaio"), max: 10 });
  // Each module hands its own tables to the export; platform asks as a service, never as a person.
  const exporter = (name: ModuleName) => new ServiceClient(moduleUrl(name), secret, "platform", [{ permission: DATA_EXPORT_PERMISSION, scope: "PLATFORM" }], { timeoutMs: 60_000 });
  return {
    pool,
    exports: {
      pool,
      storage: storageFromEnv(env),
      modules: { identity: exporter("identity"), chat: exporter("chat"), home: exporter("home"), work: exporter("work"), employee: exporter("employee"), ai: exporter("ai") },
      ttlHours: envInt("EXPORT_TTL_HOURS", 24),
      partBytes: envInt("EXPORT_PART_MB", 2000) * 1024 * 1024,
      ...(process.env.EXPORT_TMP_DIR ? { tmpDir: process.env.EXPORT_TMP_DIR } : {}),
    },
    identity: new ServiceClient(moduleUrl("identity"), secret, "platform", [
      { permission: "workspace.provision", scope: "PLATFORM" },
      { permission: "principal.resolve", scope: "PLATFORM" },
    ]),
    internalSecret: secret,
    // Only for local development and tests: lets webhooks target http:// and private addresses.
    webhooks: { allowPrivate: process.env.WEBHOOK_ALLOW_PRIVATE === "1" },
  };
}
