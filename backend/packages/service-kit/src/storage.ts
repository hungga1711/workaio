import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  CreateBucketCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import type { Readable } from "node:stream";
import { join } from "node:path";
import { isUlid } from "@workaio/shared";
import { contentDisposition, LocalStorage } from "./local-storage.js";
import { DEV_INTERNAL_SECRET } from "./production-guard.js";

/**
 * Object storage abstraction over any S3-compatible store (the bundled SeaweedFS, AWS S3, R2, MinIO…) or this
 * server's disk (LocalStorage). The backend never streams file bodies through its APIs; it authorizes, then
 * hands out short-lived signed URLs.
 */
export interface ObjectStorage {
  presignPut(key: string, contentType: string, contentLength: number, ttlSeconds: number): Promise<string>;
  presignGet(key: string, ttlSeconds: number, downloadName: string, inline?: boolean): Promise<string>;
  head(key: string): Promise<{ size: number; contentType: string } | null>;
  /** A second object with the same bytes and type, made inside the store (a whiteboard image pasted on another board). */
  copy(from: string, to: string): Promise<void>;
  delete(key: string): Promise<void>;
}

/**
 * What the whole-workspace export and delete need of the store (platform module, Admin › Settings): every object,
 * its bytes, a file put there by the server itself, and emptying it. Requests never use these: people's files move
 * through the signed URLs above.
 */
export interface StoredObject {
  key: string;
  size: number;
}
export interface ArchiveStorage {
  /** Every object whose key starts with `prefix` (all of them without one). */
  list(prefix?: string): AsyncIterable<StoredObject>;
  /** The object's bytes; null when it is gone. */
  read(key: string): Promise<Readable | null>;
  /** Stores a file from this server's disk under `key`. */
  putFile(key: string, path: string, contentType: string): Promise<void>;
  /** Deletes every object under `prefix` (the whole store without one). Returns how many. */
  deleteAll(prefix?: string): Promise<number>;
}

/** Object keys are built server-side from validated ids only; never from client paths. */
export function objectKey(kind: "documents" | "chat" | "employee", fileId: string): string {
  if (!isUlid(fileId)) throw new Error("objectKey requires a ULID file id");
  return `${kind}/${fileId}`;
}

export interface S3StorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export class S3Storage implements ObjectStorage, ArchiveStorage {
  private readonly s3: S3Client;

  constructor(private readonly cfg: S3StorageConfig) {
    this.s3 = new S3Client({
      endpoint: cfg.endpoint,
      region: cfg.region,
      forcePathStyle: true,
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
      // Since 3.729 the SDK signs a CRC32 checksum into every upload, presigned PUTs included; the browser cannot
      // send it, and SeaweedFS, MinIO and R2 answer 403. Checksums only where the API requires them, as before.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }

  async ensureBucket(): Promise<void> {
    try {
      await this.s3.send(new CreateBucketCommand({ Bucket: this.cfg.bucket }));
    } catch (e) {
      const name = (e as { name?: string }).name;
      if (name !== "BucketAlreadyOwnedByYou" && name !== "BucketAlreadyExists") throw e;
    }
  }

  presignPut(key: string, contentType: string, contentLength: number, ttlSeconds: number): Promise<string> {
    return getSignedUrl(this.s3, new PutObjectCommand({ Bucket: this.cfg.bucket, Key: key, ContentType: contentType, ContentLength: contentLength }), {
      expiresIn: ttlSeconds,
      signableHeaders: new Set(["content-type", "content-length"]),
    });
  }

  presignGet(key: string, ttlSeconds: number, downloadName: string, inline = false): Promise<string> {
    const disposition = contentDisposition(downloadName, inline);
    return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: this.cfg.bucket, Key: key, ResponseContentDisposition: disposition }), { expiresIn: ttlSeconds });
  }

  async head(key: string): Promise<{ size: number; contentType: string } | null> {
    try {
      const r = await this.s3.send(new HeadObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
      return { size: r.ContentLength ?? 0, contentType: r.ContentType ?? "application/octet-stream" };
    } catch (e) {
      const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404) return null;
      throw e;
    }
  }

  async copy(from: string, to: string): Promise<void> {
    await this.s3.send(new CopyObjectCommand({ Bucket: this.cfg.bucket, Key: to, CopySource: `${this.cfg.bucket}/${from}` }));
  }

  async delete(key: string): Promise<void> {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
  }

  async *list(prefix = ""): AsyncIterable<StoredObject> {
    let token: string | undefined;
    do {
      const r = await this.s3.send(new ListObjectsV2Command({ Bucket: this.cfg.bucket, ...(prefix ? { Prefix: prefix } : {}), ...(token ? { ContinuationToken: token } : {}) }));
      for (const o of r.Contents ?? []) if (o.Key) yield { key: o.Key, size: o.Size ?? 0 };
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
  }

  async read(key: string): Promise<Readable | null> {
    try {
      const r = await this.s3.send(new GetObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
      return (r.Body as Readable | undefined) ?? null;
    } catch (e) {
      const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404) return null;
      throw e;
    }
  }

  async putFile(key: string, path: string, contentType: string): Promise<void> {
    const { size } = await stat(path);
    await this.s3.send(new PutObjectCommand({ Bucket: this.cfg.bucket, Key: key, Body: createReadStream(path), ContentType: contentType, ContentLength: size }));
  }

  async deleteAll(prefix = ""): Promise<number> {
    let n = 0;
    let batch: string[] = [];
    const flush = async () => {
      if (!batch.length) return;
      // Quiet: only failures come back. One that the batch call refuses is deleted on its own (some stores lack it).
      try {
        await this.s3.send(new DeleteObjectsCommand({ Bucket: this.cfg.bucket, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }));
      } catch {
        for (const k of batch) await this.delete(k);
      }
      n += batch.length;
      batch = [];
    };
    for await (const o of this.list(prefix)) {
      batch.push(o.key);
      if (batch.length >= 500) await flush();
    }
    await flush();
    return n;
  }
}

export type StorageDriver = "s3" | "local";

/**
 * STORAGE_DRIVER picks the store. Unset: S3 when S3_ENDPOINT is set, or in development (the SeaweedFS container
 * of infra/local); local disk in production without S3_ENDPOINT, so a small installation needs no object store.
 */
export function storageDriver(vars: NodeJS.ProcessEnv = process.env): StorageDriver {
  const explicit = vars.STORAGE_DRIVER ?? "";
  if (explicit === "s3" || explicit === "local") return explicit;
  if (explicit) throw new Error(`STORAGE_DRIVER must be "s3" or "local", got ${explicit}`);
  if (vars.S3_ENDPOINT) return "s3";
  return vars.NODE_ENV === "production" ? "local" : "s3";
}

export function storageFromEnv(env: (k: string, d?: string) => string): (S3Storage | LocalStorage) & ObjectStorage & ArchiveStorage {
  if (storageDriver() === "local") {
    return new LocalStorage({
      // The image's volume in production; a temp folder in development.
      dir: env("STORAGE_LOCAL_DIR", process.env.NODE_ENV === "production" ? "/data/files" : join(tmpdir(), "workspace-files")),
      // The reverse proxy routes /storage/ on the app domain to the server, which serves the files.
      publicUrl: env("STORAGE_PUBLIC_URL", process.env.NODE_ENV === "production" ? process.env.APP_URL : "http://localhost:4000"),
      secret: env("INTERNAL_TOKEN_SECRET", DEV_INTERNAL_SECRET),
    });
  }
  return new S3Storage({
    endpoint: env("S3_ENDPOINT", "http://localhost:8333"),
    region: env("S3_REGION", "auto"),
    bucket: env("S3_BUCKET", "workspace-files"),
    accessKeyId: env("S3_ACCESS_KEY_ID", "workspace_dev_key"),
    secretAccessKey: env("S3_SECRET_ACCESS_KEY", "workspace_dev_secret"),
  });
}
