import type { PoolClient } from "pg";

export type CodeEntity = "task" | "project" | "document" | "employee" | "request" | "meeting" | "whiteboard";

/**
 * Formats a workspace starts with. Requests and meetings read in the workspace's language at setup: "YC" (yêu cầu)
 * and "H" (họp) in Vietnamese, "R" and "M" in English. Workspaces from before those codes existed keep the
 * Vietnamese ones (the platform's stored config fills the same defaults), so both modules agree.
 */
const DEFAULT_FORMATS: Record<CodeEntity, string> = {
  task: "T-{seq3}",
  project: "P-{seq3}",
  document: "D-{seq3}",
  employee: "EMP-{seq6}",
  request: "YC-{seq3}",
  meeting: "H-{seq3}",
  // Came with whiteboards: stored formats from before have no key and fall back to this in nextCode().
  whiteboard: "W-{seq3}",
};
export const defaultFormats = (locale?: string): Record<CodeEntity, string> =>
  locale === "en" ? { ...DEFAULT_FORMATS, request: "R-{seq3}", meeting: "M-{seq3}" } : DEFAULT_FORMATS;

/**
 * Human-readable codes. Internal id stays the ULID primary key.
 *   {id10}  first 10 chars of the ULID (unique enough, no counter)
 *   {yyyy}  current year; resets the counter per year
 *   {seqN}  per-workspace counter, zero-padded to N, incremented inside the caller's
 *           transaction (UPDATE ... RETURNING row lock), so codes never collide
 *           and a rolled-back insert does not burn a number.
 */
export async function nextCode(c: PoolClient, entity: CodeEntity, id: string, now = new Date()): Promise<string> {
  return (await nextCodes(c, entity, [id], now))[0]!;
}

/**
 * Codes for several new rows at once, in the order of their ids: the counter moves by that many in one statement, so
 * an import of a thousand tasks takes the same consecutive numbers it would one by one.
 */
export async function nextCodes(c: PoolClient, entity: CodeEntity, ids: readonly string[], now = new Date()): Promise<string[]> {
  if (!ids.length) return [];
  const s = await c.query<{ code_formats: Record<string, string> }>("SELECT code_formats FROM workspace_settings");
  const format = s.rows[0]?.code_formats?.[entity] ?? DEFAULT_FORMATS[entity];
  const year = String(now.getUTCFullYear());
  const seqMatch = format.match(/\{seq([3-9])\}/);
  let first = 0;
  if (seqMatch) {
    const period = format.includes("{yyyy}") ? year : "";
    const r = await c.query<{ value: string }>(
      `INSERT INTO code_counters (entity, period, value) VALUES ($1,$2,$3)
       ON CONFLICT (entity, period) DO UPDATE SET value = code_counters.value + $3 RETURNING value`,
      [entity, period, ids.length],
    );
    first = Number(r.rows[0]!.value) - ids.length + 1;
  }
  return ids.map((id, i) => {
    const out = format.replace("{id10}", id.slice(0, 10)).replace("{yyyy}", year);
    return seqMatch ? out.replace(seqMatch[0], String(first + i).padStart(Number(seqMatch[1]), "0")) : out;
  });
}
