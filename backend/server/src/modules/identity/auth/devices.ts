import type { Pool } from "pg";
import { sha256 } from "./crypto.js";

/**
 * Which devices an account has signed in from (auth_devices), so a sign-in from somewhere new can be told to the
 * person. A device is the browser's long-lived device cookie (the web app sets it at sign-in and sends its value
 * along); a client without one is recognised by its browser and system names instead. Nothing here asks an outside
 * service where an address is: the notice carries the address itself.
 */
export interface DeviceClient {
  deviceId?: string | null | undefined;
  userAgent?: string | null | undefined;
  ip?: string | null | undefined;
}

/** "Chrome" and "macOS" from a user agent: enough for a person to recognise their own device. */
export function describeDevice(ua: string | null | undefined): { browser: string | null; os: string | null } {
  if (!ua) return { browser: null, os: null };
  const browser = /Edg(e|A|iOS)?\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /Firefox\/|FxiOS\//.test(ua)
        ? "Firefox"
        : /Chrome\/|CriOS\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : null;
  const os = /iPhone|iPad|iPod/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Mac OS X|Macintosh/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : /CrOS/.test(ua)
            ? "ChromeOS"
            : /Linux/.test(ua)
              ? "Linux"
              : null;
  return { browser, os };
}

/** The address as the notice shows it; a loopback or private one says so instead (it names no place). */
export function originOf(ip: string | null | undefined): { ip: string | null; local: boolean } {
  const a = (ip ?? "").replace(/^::ffff:/, "").trim();
  if (!a) return { ip: null, local: false };
  const local = a === "::1" || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a) || /^(fc|fd|fe80)/i.test(a);
  return { ip: a, local };
}

const MAX_DEVICES = 50;

/**
 * Records the device of a completed sign-in. `isNew` is true when the account has signed in before, but never from
 * this device: the account's first sign-in ever (no row yet) is not news to anyone.
 */
export async function noteDevice(pool: Pool, userId: string, client: DeviceClient): Promise<{ isNew: boolean; browser: string | null; os: string | null }> {
  const { browser, os } = describeDevice(client.userAgent);
  const id = client.deviceId && /^[A-Za-z0-9_-]{16,128}$/.test(client.deviceId) ? client.deviceId : null;
  const hash = sha256(id ? `id:${id}` : `ua:${browser ?? "?"}|${os ?? "?"}`);
  const r = (
    await pool.query<{ inserted: boolean; known: number }>(
      `WITH before AS (SELECT count(*)::int AS known FROM auth_devices WHERE user_id = $1),
            put AS (
              INSERT INTO auth_devices (user_id, device_hash, label, ip) VALUES ($1,$2,$3,$4)
              ON CONFLICT (user_id, device_hash) DO UPDATE SET last_seen_at = now(), ip = coalesce(EXCLUDED.ip, auth_devices.ip), label = EXCLUDED.label
              RETURNING (xmax = 0) AS inserted
            )
       SELECT put.inserted, before.known FROM put, before`,
      [userId, hash, [browser, os].filter(Boolean).join(" · "), client.ip ?? null],
    )
  ).rows[0];
  const isNew = !!r && r.inserted && r.known > 0;
  // Bounded per account: the devices seen longest ago go first.
  if (r && r.known >= MAX_DEVICES)
    await pool.query(
      "DELETE FROM auth_devices WHERE user_id = $1 AND device_hash IN (SELECT device_hash FROM auth_devices WHERE user_id = $1 ORDER BY last_seen_at DESC OFFSET $2)",
      [userId, MAX_DEVICES],
    );
  return { isNew, browser, os };
}
