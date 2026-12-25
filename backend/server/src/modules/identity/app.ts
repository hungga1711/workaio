import "reflect-metadata";
import { MiddlewareConsumer, Module, NestModule, type INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import pg from "pg";
import { dataExportController, env, ErrorFilter, moduleUrl, principalMiddleware, appMailer, ServiceClient, type Mailer } from "@workaio/service-kit";
import { AttentionController } from "./attention.js";
import { ApiKeysController } from "./apikeys.js";
import { OAuthController } from "./oauth.js";
import { SecurityController } from "./security.js";
import { ERASURE, ErasureController, type ErasureDeps } from "./erasure.js";
import { IdentityController, POOL, USERS } from "./identity.controller.js";
import { ACCOUNTS, AccountsController } from "./accounts.controller.js";
import { AdminAccountsController } from "./admin-accounts.js";
import { SearchFeedController } from "./search-feed.js";
import { MembersSummaryController } from "./members-summary.controller.js";
import { MembersPageController } from "./members-page.controller.js";
import { ProfileController } from "./profile.controller.js";
import { AUTH, AuthController } from "./auth/auth.controller.js";
import { PasskeysController } from "./auth/passkeys.controller.js";
import { Passkeys, relyingParty } from "./auth/passkeys.js";
import { SigningKeys } from "./auth/keys.js";
import { AuthService } from "./auth/sessions.js";
import { UserDirectory } from "./auth/users.js";

export interface IdentityDeps {
  pool: pg.Pool;
  users: UserDirectory;
  auth: AuthService;
  keys: SigningKeys;
  passkeys: Passkeys;
  internalSecret: string;
  mailer: Mailer;
  appUrl: string;
  /** The modules asked what a member still holds before an erasure (erasure.ts); calls go out as the asking admin. */
  handover?: Pick<ErasureDeps, "work" | "chat" | "employee">;
}

export async function createIdentityApp(deps: IdentityDeps): Promise<INestApplication> {
  // The public keys are public: the gateway fetches them without a principal.
  const Principal = principalMiddleware(deps.internalSecret, ["/health", "/internal/auth/jwks"]);
  @Module({
    controllers: [
      // The whole-workspace export never carries what signs people in: one-time tokens and codes, the signing keys.
      dataExportController(deps.pool, {
        excludeTables: ["auth_keys", "auth_refresh_tokens", "auth_challenges", "account_tokens", "auth_recovery_codes", "oauth_codes", "oauth_tokens"],
      }),
      AuthController,
      PasskeysController,
      ApiKeysController,
      AttentionController,
      OAuthController,
      SecurityController,
      ErasureController,
      MembersSummaryController,
      MembersPageController,
      ProfileController,
      IdentityController,
      AccountsController,
      AdminAccountsController,
      SearchFeedController,
    ],
    providers: [
      { provide: POOL, useValue: deps.pool },
      { provide: USERS, useValue: deps.users },
      { provide: AUTH, useValue: { pool: deps.pool, auth: deps.auth, keys: deps.keys, passkeys: deps.passkeys } },
      { provide: ERASURE, useValue: { users: deps.users, ...(deps.handover ?? handoverClients(deps.internalSecret)) } satisfies ErasureDeps },
      { provide: ACCOUNTS, useValue: { pool: deps.pool, users: deps.users, mailer: deps.mailer, appUrl: deps.appUrl } },
    ],
  })
  class IdentityModule implements NestModule {
    configure(consumer: MiddlewareConsumer) {
      consumer.apply(Principal).forRoutes("*");
    }
  }
  const app = await NestFactory.create(IdentityModule, { logger: ["error", "warn"] });
  app.useGlobalFilters(new ErrorFilter());
  return app;
}

/** No grants of their own: every call carries the admin's principal, so the other module authorizes that person. */
function handoverClients(secret: string): Pick<ErasureDeps, "work" | "chat" | "employee"> {
  const svc = (name: "work" | "chat" | "employee") => new ServiceClient(moduleUrl(name), secret, "identity", []);
  return { work: svc("work"), chat: svc("chat"), employee: svc("employee") };
}

export function depsFromEnv(): IdentityDeps {
  const pool = new pg.Pool({ connectionString: env("IDENTITY_DATABASE_URL", "postgres://workspace_identity:app_pw@localhost:5432/workaio"), max: 10 });
  const users = new UserDirectory(pool);
  const keys = new SigningKeys(pool);
  const mailer = appMailer();
  const appUrl = env("APP_URL", "http://localhost:3000");
  return {
    pool,
    users,
    keys,
    auth: new AuthService(pool, keys, users, { mailer, appUrl }),
    // The relying party is this installation's public address (APP_URL): its host is the id, its origin the only one accepted.
    passkeys: new Passkeys(pool, users.cache, relyingParty(appUrl)),
    internalSecret: env("INTERNAL_TOKEN_SECRET", "dev-internal-secret-change-me-32bytes!"),
    mailer,
    appUrl,
  };
}
