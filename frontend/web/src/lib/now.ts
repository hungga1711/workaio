/**
 * "Now" for what is drawn relative to it ("5 minutes ago", "2 days late").
 *
 * A page is drawn twice: on the server, then again in the browser while React takes it over (hydration), and the two
 * must come out identical. A moment later is a different minute often enough that "47 minutes ago" became
 * "46 minutes ago" between the two and React threw the server's page away. So while the browser takes the page over,
 * its clock is pinned to the moment the server drew it; then the real clock runs again.
 */
let pinned: number | null = null;
let released = false;

export const now = (): number => pinned ?? Date.now();

/** Browser only, from the root provider's first render: `at` is when the server rendered the page. */
export function pinNowForHydration(at: number): void {
  if (typeof window === "undefined" || released || pinned !== null) return;
  pinned = at;
}

/** Once the page is the browser's (parts that stream in late included): back to the real clock. */
export function releaseNow(): void {
  released = true;
  pinned = null;
}
