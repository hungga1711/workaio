import { gw } from "./gateway";
import { allPages } from "./all-pages";

export interface MemberLine {
  userId: string;
  displayName: string;
  email: string;
}

/**
 * Every member of the workspace, for a server reader that needs all of them (an export that names each author):
 * `identity/members/page` read to its last page, a hundred people at a time, instead of one answer holding everyone.
 */
export function allMembers(): Promise<MemberLine[]> {
  return allPages((cursor) =>
    gw<{ members: MemberLine[]; nextCursor?: string | null }>(`/api/identity/members/page?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`).then((r) => ({
      items: r.members,
      nextCursor: r.nextCursor ?? null,
    })),
  );
}

/** The signed-in person as the member list knows them (name, owner, roles), without reading anyone else. */
export async function meAsMember(): Promise<{ userId: string; displayName: string; isOwner?: boolean; roles?: string[] } | null> {
  const r = await gw<{ me?: { userId: string; displayName: string; isOwner?: boolean; roles?: string[] } | null }>("/api/identity/members/summary?limit=1");
  return r.me ?? null;
}
