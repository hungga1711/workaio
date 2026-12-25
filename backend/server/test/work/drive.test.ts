import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import type { INestApplication } from "@nestjs/common";
import pg from "pg";
import { migrate, signInternalToken, PRINCIPAL_HEADER, S3Storage } from "@workaio/service-kit";
import { newId, type Grant, type Principal } from "@workaio/shared";
import { createWorkApp } from "../../src/modules/work/app.js";
import { resetTestDatabase } from "../test-db.js";

const SECRET = "dev-internal-secret-change-me-32bytes!";
const T = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "WORKSPACE" }));
const EMP = T("file.upload", "file.read", "document.read");
const mk = (id: string): Principal => ({ type: "user", id, teamIds: [], departmentId: null, grants: EMP });
const minh = mk("minh");
const lan = mk("lan");
const storage = new S3Storage({
  endpoint: "http://localhost:8333",
  region: "auto",
  bucket: "workspace-files",
  accessKeyId: "workspace_dev_key",
  secretAccessKey: "workspace_dev_secret",
});
let app: INestApplication;
let base: string;

async function call(p: Principal, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", [PRINCIPAL_HEADER]: await signInternalToken({ principal: p, requestId: newId() }, SECRET), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}
async function upload(p: Principal, name: string, parentId: string | null, text = "xin chào") {
  const bytes = new TextEncoder().encode(text);
  const u = (await call(p, "POST", "/drive/uploads", { name, contentType: "text/plain", size: bytes.length, parentId })).body;
  expect((await fetch(u.uploadUrl, { method: "PUT", headers: { "content-type": "text/plain" }, body: bytes })).ok).toBe(true);
  expect((await call(p, "POST", `/files/${u.fileId}/confirm`)).status).toBe(201);
  expect((await call(p, "POST", `/drive/items/${u.itemId}/finish`)).status).toBe(200);
  return u as { itemId: string; fileId: string };
}

beforeAll(async () => {
  await migrate(
    `postgres://workspace_owner:owner_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}`,
    fileURLToPath(new URL("../../migrations/work", import.meta.url)),
    "work",
  );
  // Each suite starts from an empty installation: counts and codes below assume only its own rows.
  await resetTestDatabase();
  await storage.ensureBucket();
  const pool = new pg.Pool({ connectionString: `postgres://workspace_work:app_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}`, max: 10 });
  app = await createWorkApp({ pool, storage, internalSecret: SECRET });
  await app.listen(0);
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
});
afterAll(async () => {
  await app?.close();
});

describe("drive", () => {
  it("folders and uploads; sharing a folder shares what is inside; trash and restore", async () => {
    const folder = (await call(minh, "POST", "/drive/folders", { name: "Hợp đồng" })).body;
    const f = await upload(minh, "hop-dong-abc.txt", folder.id);
    const mine = (await call(minh, "GET", `/drive?folder=${folder.id}`)).body;
    expect(mine.items.map((x: { name: string }) => x.name)).toEqual(["hop-dong-abc.txt"]);
    expect(mine.path.map((x: { name: string }) => x.name)).toEqual(["Hợp đồng"]);
    expect(mine.usedBytes).toBeGreaterThan(0);
    expect((await call(minh, "GET", "/drive")).body.items.map((x: { name: string }) => x.name)).toContain("Hợp đồng");

    // Lan cannot see it until the folder is shared with her; then she can download the file inside.
    expect((await call(lan, "GET", `/drive?folder=${folder.id}`)).status).toBe(404);
    expect((await call(lan, "GET", `/files/${f.fileId}/download`)).status).toBe(404);
    await call(minh, "PUT", `/drive/items/${folder.id}/sharing`, { visibility: "private", viewers: ["lan"] });
    expect((await call(lan, "GET", "/drive?section=shared")).body.items.map((x: { name: string }) => x.name)).toEqual(["Hợp đồng"]);
    expect((await call(lan, "GET", `/files/${f.fileId}/download`)).status).toBe(200);
    // Viewers cannot rename or upload into it.
    expect((await call(lan, "PATCH", `/drive/items/${f.itemId}`, { name: "x" })).status).toBe(403);
    expect((await call(lan, "POST", "/drive/folders", { name: "con", parentId: folder.id })).status).toBe(403);

    await call(minh, "PATCH", `/drive/items/${f.itemId}`, { starred: true, name: "hop-dong-2026.txt" });
    expect((await call(minh, "GET", "/drive?section=starred")).body.items.map((x: { name: string }) => x.name)).toEqual(["hop-dong-2026.txt"]);
    expect((await call(minh, "GET", "/drive?q=2026")).body.items).toHaveLength(1);
    await call(minh, "POST", `/drive/items/${f.itemId}/trash`, { trashed: true });
    expect((await call(minh, "GET", `/drive?folder=${folder.id}`)).body.items).toHaveLength(0);
    expect((await call(minh, "GET", "/drive?section=trash")).body.items.map((x: { id: string }) => x.id)).toContain(f.itemId);
    expect((await call(minh, "DELETE", `/drive/items/${f.itemId}`)).status).toBe(200);
    expect((await call(minh, "GET", `/files/${f.fileId}/download`)).status).toBe(404);
  });

  it("sharing a folder re-indexes every file inside, however many", async () => {
    const folder = (await call(minh, "POST", "/drive/folders", { name: "Kho lớn" })).body;
    const f = await upload(minh, "mau.txt", folder.id);
    const db = new pg.Client(`postgres://workspace_owner:owner_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}?options=-c%20search_path%3Dwork`);
    await db.connect();
    try {
      // 620 more files like the uploaded one, written straight to the tables.
      const cols = async (table: string) =>
        (
          await db.query<{ c: string }>("SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'work' AND table_name = $1 AND is_generated = 'NEVER'", [
            table,
          ])
        ).rows.map((r) => r.c);
      const copy = async (table: string, id: string, set: Record<string, string>) => {
        const names = await cols(table);
        await db.query(
          `INSERT INTO ${table} (${names.map((n) => `"${n}"`).join(",")}) SELECT ${names.map((n) => set[n] ?? `t."${n}"`).join(",")} FROM ${table} t, generate_series(1, 620) g WHERE t.id = $1`,
          [id],
        );
      };
      await copy("files", f.fileId, { id: "'bulk-f-' || g", object_key: "t.object_key || g" });
      await copy("drive_items", f.itemId, { id: "'bulk-i-' || g", file_id: "'bulk-f-' || g", name: "'bulk ' || g" });
      await db.query(
        "INSERT INTO file_texts (file_id, status) SELECT id, 'done' FROM files WHERE id = $1 OR id LIKE 'bulk-f-%' ON CONFLICT (file_id) DO UPDATE SET status = 'done'",
        [f.fileId],
      );
      await db.query("DELETE FROM outbox");
      expect((await call(minh, "PUT", `/drive/items/${folder.id}/sharing`, { visibility: "private", viewers: ["lan"] })).status).toBeLessThan(300);
      const n = (await db.query<{ n: number }>("SELECT count(DISTINCT aggregateid)::int AS n FROM outbox WHERE type = 'work.knowledge.changed.v1' AND aggregateid LIKE 'file:%'"))
        .rows[0]!.n;
      expect(n).toBe(621);
    } finally {
      await db.query("DELETE FROM drive_items WHERE id LIKE 'bulk-%'");
      await db.query("DELETE FROM files WHERE id LIKE 'bulk-%'");
      await db.end();
    }
  });

  it("has no storage quota (a quota header is ignored); a folder cannot move into itself", async () => {
    const big = await call(
      minh,
      "POST",
      "/drive/uploads",
      { name: "video.mp4", contentType: "video/mp4", size: 400 * 1024 * 1024, parentId: null },
      { "x-drive-quota-gb": "0.0001" },
    );
    expect(big.status).toBe(201);
    // Any kind of file but programs and scripts: an HTML export is fine (it only ever comes back as a download).
    expect((await call(minh, "POST", "/drive/uploads", { name: "x.html", contentType: "text/html", size: 10, parentId: null })).status).toBe(201);
    expect((await call(minh, "POST", "/drive/uploads", { name: "setup.exe", contentType: "application/octet-stream", size: 10, parentId: null })).status).toBe(400);
    expect((await call(minh, "POST", "/drive/uploads", { name: "photo.png", contentType: "application/x-msdownload", size: 10, parentId: null })).status).toBe(400);
    const a = (await call(minh, "POST", "/drive/folders", { name: "A" })).body;
    const b = (await call(minh, "POST", "/drive/folders", { name: "B", parentId: a.id })).body;
    expect((await call(minh, "PATCH", `/drive/items/${a.id}`, { parentId: b.id })).status).toBe(400);
  });

  it("a folder comes a page at a time: folders first, then files, by name as Vietnamese sorts it, nothing twice or missing", async () => {
    const thu = mk("thu");
    const big = (await call(thu, "POST", "/drive/folders", { name: "Lớn" })).body;
    // 12 folders and 260 files, written straight to the table (an upload each would be 780 requests).
    const names = ["Ánh", "an", "Bình", "bảng lương", "Đạt", "dự án", "Em", "ê", "Zalo", "ô tô", "Oanh", "ở nhà"];
    const owner = new pg.Client(`postgres://workspace_owner:owner_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}?options=-c%20search_path%3Dwork`);
    await owner.connect();
    for (const [i, n] of names.entries())
      await owner.query("INSERT INTO drive_items (id, kind, name, parent_id, owner_id) VALUES ($1,'folder',$2,$3,'thu')", [`pf${i}`, n, big.id]);
    await owner.query(
      `INSERT INTO drive_items (id, kind, name, parent_id, owner_id, size, content_type)
       SELECT 'px' || i, 'file', CASE WHEN i % 13 = 0 THEN 'trùng tên.txt' ELSE 'tệp ' || lpad((i * 7 % 260)::text, 3, '0') || '.txt' END, $1, 'thu', 10, 'text/plain'
         FROM generate_series(1, 260) i`,
      [big.id],
    );
    // Not in the folder: trashed, and an upload that never finished.
    await owner.query("INSERT INTO drive_items (id, kind, name, parent_id, owner_id, trashed_at) VALUES ('pt1','file','aaa đã xoá.txt',$1,'thu', now())", [big.id]);
    await owner.end();

    type Row = { id: string; kind: string; name: string };
    const walk = async (base: string, limit?: number) => {
      const all: Row[] = [];
      const sizes: number[] = [];
      let cursor: string | null = null;
      do {
        const r = await call(thu, "GET", `${base}${limit ? `&limit=${limit}` : ""}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
        expect(r.status).toBe(200);
        all.push(...r.body.items);
        sizes.push(r.body.items.length);
        cursor = r.body.nextCursor;
      } while (cursor);
      return { all, sizes };
    };
    const { all, sizes } = await walk(`/drive?folder=${big.id}`);
    expect(sizes).toEqual([100, 100, 72]);
    expect(new Set(all.map((x) => x.id)).size).toBe(272);
    expect(all.slice(0, 12).every((x) => x.kind === "folder")).toBe(true);
    expect(all.slice(12).every((x) => x.kind === "file")).toBe(true);
    const vi = new Intl.Collator("vi");
    const sorted = [...all].sort((a, b) => (a.kind === b.kind ? vi.compare(a.name, b.name) || (a.id < b.id ? -1 : 1) : a.kind === "folder" ? -1 : 1));
    expect(all.map((x) => x.name)).toEqual(sorted.map((x) => x.name));
    // Twenty files share one name: the id breaks the tie, across a page edge too.
    const small = await walk(`/drive?folder=${big.id}`, 7);
    expect(small.sizes.slice(0, -1).every((n) => n === 7)).toBe(true);
    expect(small.all.map((x) => x.id)).toEqual(all.map((x) => x.id));
    // Each page still says where it is and what may be done there.
    const first = (await call(thu, "GET", `/drive?folder=${big.id}&limit=5`)).body;
    expect(first.path.map((x: { name: string }) => x.name)).toEqual(["Lớn"]);
    expect(first.canEdit).toBe(true);

    // My Drive's top level pages the same way, and only holds what is the person's own.
    const owner2 = new pg.Client(`postgres://workspace_owner:owner_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}?options=-c%20search_path%3Dwork`);
    await owner2.connect();
    await owner2.query(
      "INSERT INTO drive_items (id, kind, name, owner_id, size, content_type) SELECT 'pr' || i, 'file', 'gốc ' || i, 'thu', 1, 'text/plain' FROM generate_series(1, 150) i",
    );
    await owner2.end();
    const root = await walk("/drive?x=1");
    expect(root.sizes).toEqual([100, 51]);
    expect(root.all[0]).toMatchObject({ kind: "folder", name: "Lớn" });
    expect((await call(minh, "GET", "/drive")).body.items.some((x: Row) => x.id.startsWith("pr"))).toBe(false);

    // A cursor that is not one of ours, and a page size out of range.
    expect((await call(thu, "GET", `/drive?folder=${big.id}&cursor=not-a-cursor`)).status).toBe(400);
    expect((await call(thu, "GET", `/drive?folder=${big.id}&cursor=${Buffer.from(JSON.stringify(["shelf", "a", "b"])).toString("base64url")}`)).status).toBe(400);
    expect((await call(thu, "GET", `/drive?folder=${big.id}&limit=5000`)).status).toBe(400);
    // Paging opens nothing: someone the folder is not shared with gets no page of it, with or without a cursor.
    expect((await call(lan, "GET", `/drive?folder=${big.id}&cursor=${encodeURIComponent(first.nextCursor)}`)).status).toBe(404);
    expect((await call({ ...lan, grants: [] }, "GET", "/drive")).status).toBe(403);
  });

  it("a finished upload answers with the row its folder lists", async () => {
    const bytes = new TextEncoder().encode("abc");
    const u = (await call(minh, "POST", "/drive/uploads", { name: "moi.txt", contentType: "text/plain", size: bytes.length, parentId: null })).body;
    await fetch(u.uploadUrl, { method: "PUT", headers: { "content-type": "text/plain" }, body: bytes });
    await call(minh, "POST", `/files/${u.fileId}/confirm`);
    const done = (await call(minh, "POST", `/drive/items/${u.itemId}/finish`)).body;
    expect(done.item).toMatchObject({ id: u.itemId, kind: "file", name: "moi.txt", fileId: u.fileId, size: 3, trashedAt: null, starred: false });
  });

  it("search, shared with me and the bin come a page at a time too; recent is the latest 50 and says when it is cut", async () => {
    const ha = mk("ha");
    const khoa = mk("khoa");
    const owner = new pg.Client(`postgres://workspace_owner:owner_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}?options=-c%20search_path%3Dwork`);
    await owner.connect();
    // Hà's: 130 files and 3 folders named "hop dong …", 120 of the files shared with Khoa; 25 more of hers in the bin.
    // Khoa also may not open 140 of someone else's files with the same words in their name.
    await owner.query(
      `INSERT INTO drive_items (id, kind, name, owner_id, size, content_type, shared_with, updated_at)
       SELECT 'sh' || i, 'file', 'hop dong ' || lpad(i::text, 3, '0'), 'ha', 1, 'text/plain',
              CASE WHEN i <= 120 THEN ARRAY['khoa'] ELSE '{}'::text[] END, now() - i * interval '1 minute' FROM generate_series(1, 130) i`,
    );
    await owner.query(
      "INSERT INTO drive_items (id, kind, name, owner_id, shared_with) SELECT 'sf' || i, 'folder', 'hop dong thu muc ' || i, 'ha', ARRAY['khoa'] FROM generate_series(1, 3) i",
    );
    await owner.query(
      "INSERT INTO drive_items (id, kind, name, owner_id, size, content_type, updated_at) SELECT 'so' || i, 'file', 'hop dong rieng ' || i, 'nguoi-khac', 1, 'text/plain', now() + interval '1 hour' FROM generate_series(1, 140) i",
    );
    await owner.query(
      "INSERT INTO drive_items (id, kind, name, owner_id, size, content_type, trashed_at) SELECT 'st' || i, 'file', 'da xoa ' || lpad(i::text, 2, '0'), 'ha', 1, 'text/plain', now() FROM generate_series(1, 25) i",
    );
    await owner.end();
    type Row = { id: string; kind: string; name: string };
    const walk = async (who: Principal, base: string, limit: number) => {
      const all: Row[] = [];
      const sizes: number[] = [];
      let cursor: string | null = null;
      do {
        const r = await call(who, "GET", `${base}&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
        expect(r.status, JSON.stringify(r.body)).toBe(200);
        all.push(...r.body.items);
        sizes.push(r.body.items.length);
        cursor = r.body.nextCursor;
        expect(sizes.length).toBeLessThan(40);
      } while (cursor);
      return { all, sizes };
    };
    // Search: only what Khoa may open, every match once, full pages although 140 rows between them were dropped.
    const found = await walk(khoa, "/drive?q=hop%20dong", 50);
    expect(found.sizes).toEqual([50, 50, 23]);
    expect(new Set(found.all.map((x) => x.id)).size).toBe(123);
    expect(found.all.slice(0, 3).every((x) => x.kind === "folder")).toBe(true);
    expect(found.all.some((x) => x.id.startsWith("so"))).toBe(false);
    expect((await walk(ha, "/drive?q=hop%20dong", 60)).all).toHaveLength(133);
    // Shared with me.
    const shared = await walk(khoa, "/drive?section=shared", 50);
    expect(shared.sizes).toEqual([50, 50, 23]);
    expect(shared.all.map((x) => x.name).slice(3, 6)).toEqual(["hop dong 001", "hop dong 002", "hop dong 003"]);
    expect((await walk(ha, "/drive?section=shared", 50)).all).toEqual([]);
    // The bin.
    const bin = await walk(ha, "/drive?section=trash", 10);
    expect(bin.sizes).toEqual([10, 10, 5]);
    expect(bin.all.map((x) => x.name)).toEqual(Array.from({ length: 25 }, (_, i) => `da xoa ${String(i + 1).padStart(2, "0")}`));
    expect((await walk(khoa, "/drive?section=trash", 10)).all).toEqual([]);
    // Recent: the 50 latest Khoa may open (the 140 newer ones are not his), and it says there are older ones.
    const recent = (await call(khoa, "GET", "/drive?section=recent")).body;
    expect(recent.items).toHaveLength(50);
    expect(recent).toMatchObject({ truncated: true, nextCursor: null });
    expect(new Set(recent.items.map((x: Row) => x.name))).toEqual(new Set(Array.from({ length: 50 }, (_, i) => `hop dong ${String(i + 1).padStart(3, "0")}`)));
    expect((await call(mk("moi"), "GET", "/drive?section=recent")).body).toMatchObject({ items: [], truncated: false });
    expect((await call(khoa, "GET", "/drive?section=shared&cursor=nonsense")).status).toBe(400);
  });
});
