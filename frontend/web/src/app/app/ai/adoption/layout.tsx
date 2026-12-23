import { aiMonitoring } from "@/lib/ai";
import { AdoptionNav, type AdoptionView } from "@/components/ai-hub/AdoptionNav";

/**
 * Áp dụng AI: the ideas work for everyone from the work itself; usage and the prompt library need staff AI use to be
 * recorded (Admin › AI). The weekly report, for people who follow a team, opens from Usage.
 */
export default async function AdoptionLayout({ children }: { children: React.ReactNode }) {
  const views: AdoptionView[] = (await aiMonitoring()) ? ["ideas", "usage", "library"] : ["ideas"];
  return (
    <>
      <AdoptionNav views={views} />
      {children}
    </>
  );
}
