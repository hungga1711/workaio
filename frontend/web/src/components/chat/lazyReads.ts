import { api } from "@/lib/client";
import { allPages } from "@/lib/all-pages";

// Reads of paged lists the conversation needs whole. Kept out of the conversation's first load (it imports this
// file on demand): the route's JavaScript budget has no room for them.

export interface ScheduledMessage {
  id: string;
  body: string;
  at: string;
}

/** My messages waiting to go out in one conversation: every page (they are few). */
export const scheduledIn = (channelId: string): Promise<ScheduledMessage[]> =>
  allPages((cursor) =>
    api<{ scheduled: ScheduledMessage[]; nextCursor?: string | null }>(`chat/scheduled?channelId=${channelId}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`).then(
      (r) => ({
        items: r.scheduled,
        nextCursor: r.nextCursor ?? null,
      }),
    ),
  );

/** Every task assigned to me (the list is paged: all pages), for the pickers on a message. */
export const myTasks = <T>(): Promise<T[]> =>
  allPages((cursor) =>
    api<{ tasks: T[]; nextCursor?: string | null }>(`work/tasks?scope=assigned${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`).then((r) => ({
      items: r.tasks,
      nextCursor: r.nextCursor ?? null,
    })),
  );

/** Every page I may open, newest first (the list is paged: all pages), for the "link a page" picker of a thread. */
export const allDocs = (): Promise<{ id: string; title: string }[]> =>
  allPages((cursor) =>
    api<{ documents: { id: string; title: string }[]; nextCursor?: string | null }>(`work/docs${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`).then((r) => ({
      items: r.documents,
      nextCursor: r.nextCursor ?? null,
    })),
  );
