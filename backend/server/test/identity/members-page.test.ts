import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fileURLToPath } from "node:url";
import type { INestApplication } from "@nestjs/common";
import { logger, MailNotConfiguredError, migrate, signInternalToken, PRINCIPAL_HEADER, type Mailer } from "@workaio/service-kit";
import { newId, type Principal } from "@workaio/shared";
import pg from "pg";
import { createIdentityApp, depsFromEnv } from "../../src/modules/identity/app.js";
import { resetTestDatabase } from "../test-db.js";

/** Admin › Members reads `GET members/page`: filtered and ordered on the server, a page at a time. */
const SECRET = "dev-internal-secret-change-me-32bytes!";
const OWNER_URL = process.env.OWNER_DATABASE_URL!;
const gateway: Principal = {
  type: "service",
  id: "gateway",
  teamIds: [],
  departmentId: null,
  grants: [
    { permission: "workspace.provision", scope: "PLATFORM" },
    { permission: "principal.resolve", scope: "PLATFORM" },
  ],
};
const run = newId().toLowerCase().slice(-8);
let app: INestApplication;
let base: string;
let owner: Principal;
let db: pg.Client;
let deps: ReturnType<typeof depsFromEnv>;

async function call(p: Principal, path: string) {
  const res = await fetch(`${base}${path}`, { headers: { [PRINCIPAL_HEADER]: await signInternalToken({ principal: p, requestId: newId() }, SECRET) } });
  return { status: res.status, body: await res.json() };
}
async function post(p: Principal, path: string, body: unknown) {
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", [PRINCIPAL_HEADER]: await signInternalToken({ principal: p, requestId: newId() }, SECRET) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

type Row = { userId: string; displayName: string; email: string; status: string; roles: string[]; departmentId: string | null; isOwner: boolean };
/** Every page of a filter, following the cursor. */
async function walk(qs: string, limit = 50) {
  const out: Row[] = [];
  let cursor: string | null = null;
  let pages = 0;
  let total = -1;
  do {
    const r: { status: number; body: { members: Row[]; nextCursor: string | null; total: number } } = await call(
      owner,
      `/members/page?limit=${limit}${qs ? `&${qs}` : ""}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
    );
    expect(r.status).toBe(200);
    expect(r.body.members.length).toBeLessThanOrEqual(limit);
    out.push(...r.body.members);
    cursor = r.body.nextCursor;
    total = r.body.total;
    pages++;
  } while (cursor);
  return { rows: out, pages, total };
}

const N = 230;

beforeAll(async () => {
  await resetTestDatabase();
  await migrate(OWNER_URL, fileURLToPath(new URL("../../migrations/identity", import.meta.url)), "identity");
  deps = depsFromEnv();
  app = await createIdentityApp(deps);
  await app.listen(0);
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
  const r = await post(gateway, "/internal/workspace/bootstrap", {
    name: "Công ty Đông Người",
    owner: { email: `owner-${run}@example.com`, displayName: "Trần Minh", password: "Passw0rd!dev" },
  });
  owner = (await post(gateway, "/internal/resolve", { userId: r.body.ownerUserId })).body as Principal;
  // A few hundred accounts written straight to the table (inviting each through the API sends 230 e-mails): names
  // that repeat (the cursor must break ties by id), three statuses, two departments and none.
  db = new pg.Client(`${OWNER_URL}?options=-c%20search_path%3Didentity`);
  await db.connect();
  await db.query(
    `INSERT INTO members (user_id, email, display_name, status, department_id)
     SELECT 'u' || lpad(i::text, 4, '0'), 'p' || i || '-${run}@example.com',
            CASE WHEN i % 10 = 0 THEN 'Nguyễn Văn Trùng' WHEN i % 7 = 0 THEN '100%_done ' || i ELSE 'Người ' || lpad(i::text, 4, '0') END,
            CASE WHEN i % 9 = 0 THEN 'disabled' WHEN i % 4 = 0 THEN 'invited' ELSE 'active' END,
            CASE WHEN i % 3 = 0 THEN 'dept-a' WHEN i % 3 = 1 THEN 'dept-b' END
       FROM generate_series(1, $1) i`,
    [N],
  );
  await db.query(
    `INSERT INTO member_roles (user_id, role_id) SELECT m.user_id, r.id FROM members m, roles r WHERE r.name = 'Manager' AND m.user_id LIKE 'u%' AND right(m.user_id, 1) = '5'`,
  );
});
afterAll(async () => {
  await db?.end();
  await app?.close();
});

describe("GET members/page", () => {
  it("walks everyone in name order, page by page, each person once", async () => {
    const all = (await call(owner, "/members")).body.members as Row[];
    expect(all).toHaveLength(N + 1);
    const { rows, pages, total } = await walk("");
    expect(pages).toBe(5);
    expect(total).toBe(N + 1);
    expect(new Set(rows.map((r) => r.userId)).size).toBe(N + 1);
    // The same people, with the same fields, as the list that loads everyone.
    const key = (r: Row) => r.userId;
    const sorted = (xs: Row[]) => [...xs].sort((a, b) => (key(a) < key(b) ? -1 : 1));
    expect(sorted(rows).map((r) => ({ ...r }))).toEqual(sorted(all).map((r) => ({ ...r })));
    // Ordered by name, ties by id (the order the database sorts in, so no page repeats or skips a tie).
    const expected = (await db.query<{ user_id: string }>("SELECT user_id FROM members ORDER BY display_name, user_id")).rows.map((r) => r.user_id);
    expect(rows.map(key)).toEqual(expected);
    // A small page size walks the same list.
    expect((await walk("", 7)).rows.map(key)).toEqual(expected);
  });

  it("filters by name or e-mail, status, department and role on the server, with the matching total", async () => {
    const all = (await call(owner, "/members")).body.members as Row[];
    const cases: [string, (m: Row) => boolean][] = [
      ["q=tr%C3%B9ng", (m) => m.displayName.includes("Trùng")],
      [`q=p12`, (m) => m.email.includes("p12")],
      ["status=invited", (m) => m.status === "invited"],
      ["status=disabled", (m) => m.status === "disabled"],
      ["department=dept-a", (m) => m.departmentId === "dept-a"],
      ["department=-", (m) => m.departmentId === null],
      ["role=Manager", (m) => m.roles.includes("Manager")],
      ["role=Manager&status=active&department=dept-b", (m) => m.roles.includes("Manager") && m.status === "active" && m.departmentId === "dept-b"],
      // What the person typed is text to find: % and _ are not wildcards.
      ["q=100%25_done", (m) => m.displayName.includes("100%_done")],
      ["q=%25", (m) => m.displayName.includes("%")],
      ["q=nobody-by-this-name", () => false],
    ];
    for (const [qs, want] of cases) {
      const { rows, total } = await walk(qs, 20);
      const expected = all
        .filter(want)
        .map((m) => m.userId)
        .sort();
      expect(rows.map((r) => r.userId).sort(), qs).toEqual(expected);
      expect(total, qs).toBe(expected.length);
    }
    expect(all.filter((m) => m.displayName.includes("100%_done")).length).toBeGreaterThan(20);
  });

  it("counts the whole workspace by status whatever the filter, and says whether the caller owns it", async () => {
    const all = (await call(owner, "/members")).body.members as Row[];
    const n = (s: string) => all.filter((m) => m.status === s).length;
    const r = await call(owner, "/members/page?q=nobody-by-this-name");
    expect(r.body).toMatchObject({ members: [], nextCursor: null, total: 0, counts: { active: n("active"), invited: n("invited"), disabled: n("disabled") }, meIsOwner: true });
  });

  it("refuses a bad cursor, a bad filter and a caller without member.read", async () => {
    expect((await call(owner, "/members/page?cursor=not-a-cursor")).status).toBe(400);
    expect((await call(owner, "/members/page?status=gone")).status).toBe(400);
    expect((await call(owner, "/members/page?limit=1000")).status).toBe(400);
    const nobody: Principal = { type: "user", id: "u0001", teamIds: [], departmentId: null, grants: [] };
    expect((await call(nobody, "/members/page")).status).toBe(403);
  });
});

describe("POST members/lookup", () => {
  it("finds the members a pasted list names, by e-mail or full name, case ignored, and nobody else", async () => {
    const r = await post(owner, "/members/lookup", { keys: [`P12-${run}@EXAMPLE.com`, "người 0013", "  Trần Minh ", "nobody@example.com", ""] });
    expect(r.status).toBe(200);
    const found = r.body.members as { userId: string; email: string; displayName: string; status: string }[];
    expect(found.map((m) => m.userId).sort()).toEqual([owner.id, "u0012", "u0013"].sort());
    expect(found.find((m) => m.userId === "u0012")).toEqual({ userId: "u0012", email: `p12-${run}@example.com`, displayName: "Người 0012", status: "invited" });
    // A name many people share brings each of them; nothing asked for brings nothing.
    const same = (await post(owner, "/members/lookup", { keys: ["nguyễn văn trùng"] })).body.members as { userId: string }[];
    expect(same).toHaveLength(Math.floor(N / 10));
    expect((await post(owner, "/members/lookup", { keys: [] })).body).toEqual({ members: [] });
    // What was typed is compared whole: a part of a name or a wildcard matches nobody.
    expect((await post(owner, "/members/lookup", { keys: ["người", "%", "p12"] })).body).toEqual({ members: [] });
  });

  it("refuses a caller without member.read and a list that is too long", async () => {
    const nobody: Principal = { type: "user", id: "u0001", teamIds: [], departmentId: null, grants: [] };
    expect((await post(nobody, "/members/lookup", { keys: ["x"] })).status).toBe(403);
    expect((await post(owner, "/members/lookup", { keys: Array.from({ length: 1001 }, (_, i) => `k${i}`) })).status).toBe(400);
    expect((await post(owner, "/members/lookup", {})).status).toBe(400);
  });
});

describe("inviting on a server without email", () => {
  it("hands the activation link back and logs one plain line, not an error", async () => {
    // What smtpMailer() is without SMTP_URL: every send refuses.
    const noMail: Mailer = {
      configured: false,
      async send() {
        throw new MailNotConfiguredError();
      },
    };
    const quiet = await createIdentityApp({ ...deps, mailer: noMail });
    await quiet.listen(0);
    const url = (await quiet.getUrl()).replace("[::1]", "127.0.0.1");
    const errors = vi.spyOn(logger, "error");
    const infos = vi.spyOn(logger, "info");
    try {
      const res = await fetch(`${url}/members/invite`, {
        method: "POST",
        headers: { "content-type": "application/json", [PRINCIPAL_HEADER]: await signInternalToken({ principal: owner, requestId: newId() }, SECRET) },
        body: JSON.stringify({ email: `no-mail-${run}@example.com`, displayName: "Không Có Thư", roleNames: ["Employee"] }),
      });
      const body = (await res.json()) as { emailed: boolean; activationUrl: string | null; activationKind: string | null; emailConfigured: boolean };
      expect(res.status, JSON.stringify(body)).toBeLessThan(300);
      // The admin still gets the link to hand over.
      expect(body).toMatchObject({ emailed: false, activationKind: "activate", emailConfigured: false });
      expect(body.activationUrl).toMatch(/\/activate\?token=/);
      expect(errors).not.toHaveBeenCalled();
      const line = infos.mock.calls.find((c) => typeof c[1] === "string" && c[1].includes("no email configured"));
      expect(line).toBeTruthy();
      // No error object, so no stack in the log.
      expect(JSON.stringify(line![0])).not.toMatch(/stack|MailNotConfigured/);
    } finally {
      errors.mockRestore();
      infos.mockRestore();
      await quiet.close();
    }
  });
});
