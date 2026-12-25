/**
 * Team today's paging (`GET attendance/team`). People come worst first, in the order a manager acts on them, then by
 * name; the cursor is the last row's place in that order.
 */
export const TEAM_STATES = ["missed", "late", "notIn", "in", "left", "leave", "off"] as const;
export type TeamState = (typeof TEAM_STATES)[number];

export const TEAM_PAGE_DEFAULT = 100;
export const TEAM_PAGE_MAX = 500;

/** `limit` as asked, within 1…TEAM_PAGE_MAX; the default when it is missing or not a number. */
export function teamPageSize(limit: string | undefined): number {
  const n = Math.floor(Number(limit));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, TEAM_PAGE_MAX) : TEAM_PAGE_DEFAULT;
}

export interface TeamCursor {
  /** 1-based place of the state in TEAM_STATES (Postgres `array_position`). */
  rank: number;
  name: string;
  userId: string;
}

export function encodeTeamCursor(state: TeamState, name: string, userId: string): string {
  return Buffer.from(JSON.stringify([TEAM_STATES.indexOf(state) + 1, name, userId])).toString("base64url");
}

/** null for anything that is not a cursor this list gave out. */
export function decodeTeamCursor(cursor: string): TeamCursor | null {
  try {
    const v: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (!Array.isArray(v) || v.length !== 3) return null;
    const [rank, name, userId] = v as unknown[];
    if (typeof rank !== "number" || !Number.isInteger(rank) || rank < 1 || rank > TEAM_STATES.length) return null;
    if (typeof name !== "string" || typeof userId !== "string") return null;
    return { rank, name, userId };
  } catch {
    return null;
  }
}
