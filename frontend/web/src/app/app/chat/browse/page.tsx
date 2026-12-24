import { gw } from "@/lib/gateway";
import { readPage } from "@/lib/page-read";
import { ReadFailed } from "@/components/ui/ReadFailed";
import type { ChannelSummary } from "@/components/shell/types";
import { ChannelBrowser, type BrowseChannel } from "@/components/chat/ChannelBrowser";
import type { Metadata } from "next";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("chat.browser.title") };
}

export default async function BrowsePage() {
  const read = await readPage(
    gw<{
      channels: ChannelSummary[];
      browsable: BrowseChannel[];
      browsableNextCursor?: string | null;
      browsableTotal?: number;
      archived?: BrowseChannel[];
      archivedNextCursor?: string | null;
      archivedTotal?: number;
    }>("/api/chat/channels"),
  );
  if (!read.data) return <ReadFailed status={read.failed} />;
  const r = read.data;
  // The first page of each list comes with the channel list; an older server (or a recorded answer) sends no cursor
  // and no total, which reads as "this is all of them".
  return (
    <ChannelBrowser
      joined={r.channels.filter((c) => c.kind === "public" || c.kind === "private")}
      browsable={{ items: r.browsable, nextCursor: r.browsableNextCursor ?? null }}
      browsableTotal={r.browsableTotal ?? r.browsable.length}
      archived={{ items: r.archived ?? [], nextCursor: r.archivedNextCursor ?? null }}
      archivedTotal={r.archivedTotal ?? r.archived?.length ?? 0}
    />
  );
}
