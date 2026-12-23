#!/usr/bin/env node
/**
 * Waits until the local file store (SeaweedFS, infra/local) takes a write and gives it back. Its port answers a few
 * seconds before it can store anything, and a test that uploads in that gap fails with "socket hang up" or
 * "other side closed". CI runs this after `docker compose up` (.github/actions/test-stack).
 *
 *   node tooling/scripts/wait-s3.mjs [seconds, default 120]
 */
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const { S3Client, CreateBucketCommand, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = createRequire(join(root, "backend/packages/service-kit/package.json"))(
  "@aws-sdk/client-s3",
);
const Bucket = process.env.S3_BUCKET ?? "workspace-files";
const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT ?? "http://localhost:8333",
  region: "auto",
  forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "workspace_dev_key", secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "workspace_dev_secret" },
});
const until = Date.now() + Number(process.argv[2] ?? 120) * 1000;
const Key = `_ready/${Date.now()}`;
let last;
// Three round trips in a row: the first success can still be followed by a dropped connection while it settles.
for (let ok = 0; ok < 3;) {
  try {
    await s3.send(new CreateBucketCommand({ Bucket })).catch((e) => {
      if (!/BucketAlready/.test(e.name)) throw e;
    });
    await s3.send(new PutObjectCommand({ Bucket, Key, Body: "ready" }));
    if ((await (await s3.send(new GetObjectCommand({ Bucket, Key }))).Body.transformToString()) !== "ready") throw new Error("read back something else");
    await s3.send(new DeleteObjectCommand({ Bucket, Key }));
    ok++;
  } catch (e) {
    ok = 0;
    last = e;
    if (Date.now() > until) {
      console.error(`file store not ready: ${last?.name ?? ""} ${last?.message ?? last}`);
      process.exit(1);
    }
  }
  await new Promise((r) => setTimeout(r, 1000));
}
console.log("file store ready");
