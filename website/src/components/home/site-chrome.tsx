import Link from "next/link";
import { Mark } from "@/components/brand";
import { SITE, repoFile } from "@/lib/site";
import { NAV } from "@/lib/nav";
import { HeaderNav } from "./header-nav";
import { Container, GitHubIcon } from "./primitives";

const external = (href: string) => (href.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {});

const small =
  "h-8 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal";

export function SiteHeader() {
  return (
    <header className="bg-ground/60 data-scrolled:border-hair data-scrolled:bg-ground/85 sticky top-0 z-40 border-b border-transparent backdrop-blur-md transition-[border-color,background-color] duration-300">
      <Container className="flex h-14 items-center gap-4 md:gap-8">
        <Link href="/" aria-label="Workaio home" className="text-ink flex items-center gap-2">
          <Mark className="size-7" />
          <span className="text-[1.0625rem] font-medium tracking-[-0.04em]">Workaio</span>
        </Link>
        <HeaderNav />
        <div className="ml-auto flex items-center gap-2">
          <a
            href={SITE.demo}
            target="_blank"
            rel="noreferrer"
            className={`${small} bg-panel text-ink hidden shadow-[0_0_0_1px_var(--color-hair)] hover:bg-[var(--color-muted)] sm:inline-flex`}
          >
            Live demo
          </a>
          <a
            href={SITE.repo}
            target="_blank"
            rel="noreferrer"
            className={`${small} bg-panel text-ink hidden shadow-[0_0_0_1px_var(--color-hair)] hover:bg-[var(--color-muted)] sm:inline-flex`}
          >
            <GitHubIcon className="size-3.5" />
            GitHub
          </a>
          <Link href="/docs/quick-start" className={`${small} bg-ink text-ground inline-flex hover:bg-[#d4d4d4]`}>
            Get started
          </Link>
          <details className="relative lg:hidden">
            <summary
              className={`${small} bg-panel text-ink flex cursor-pointer list-none px-2 shadow-[0_0_0_1px_var(--color-hair)] [&::-webkit-details-marker]:hidden`}
              aria-label="Menu"
            >
              <svg viewBox="0 0 16 16" className="size-4" fill="none" aria-hidden>
                <path d="M2.5 5.5h11M2.5 10.5h11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </summary>
            <div className="bg-panel absolute right-0 mt-2 w-56 rounded-xl p-1.5 shadow-[0_0_0_1px_var(--color-hair),0_8px_24px_rgba(0,0,0,0.08)]">
              {[...NAV, { label: "Live demo", href: SITE.demo }, { label: "GitHub", href: SITE.repo }].map((n) => (
                <Link
                  key={n.href}
                  href={n.href}
                  {...external(n.href)}
                  className="text-ink focus-visible:outline-signal block rounded-md px-3 py-2 text-sm hover:bg-[var(--color-muted)] focus-visible:outline-2"
                >
                  {n.label}
                </Link>
              ))}
            </div>
          </details>
        </div>
      </Container>
    </header>
  );
}

const FOOTER = [
  {
    title: "Product",
    links: [
      { label: "Live demo", href: SITE.demo },
      { label: "Agent workflows", href: "/#workflows" },
      { label: "How it fits", href: "/#overview" },
      { label: "Measure AI", href: "/#measure" },
    ],
  },
  {
    title: "Docs",
    links: [
      { label: "Quick start", href: "/docs/quick-start" },
      { label: "Self-hosting", href: "/docs/self-hosting/configuration" },
      { label: "Contributing", href: "/docs/contributing" },
    ],
  },
  {
    title: "Project",
    links: [
      { label: "GitHub", href: SITE.repo },
      { label: "Changelog", href: repoFile("CHANGELOG.md") },
      { label: "Security", href: repoFile("SECURITY.md") },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="border-hair border-t bg-[#050505]">
      <Container className="grid gap-10 py-14 sm:grid-cols-3 lg:grid-cols-[1.6fr_1fr_1fr_1fr]">
        <div className="sm:col-span-3 lg:col-span-1">
          <Link href="/" className="text-ink inline-flex items-center gap-2.5" aria-label="Workaio home">
            <Mark className="size-7" />
            <span className="text-base font-medium tracking-[-0.03em]">Workaio</span>
          </Link>
          <p className="text-ink-3 mt-4 max-w-[34ch] text-sm leading-relaxed">The self-hosted workspace connected to your team&apos;s AI agents.</p>
          <a
            href={SITE.repo}
            target="_blank"
            rel="noreferrer"
            className="text-ink focus-visible:outline-signal mt-5 inline-flex h-8 items-center gap-2 rounded-md px-3 text-sm shadow-[0_0_0_1px_var(--color-hair-strong)] transition-colors hover:bg-[var(--color-muted)] focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            <GitHubIcon className="size-4" /> Star on GitHub
          </a>
        </div>
        {FOOTER.map((col) => (
          <div key={col.title}>
            <p className="text-ink-4 text-xs font-medium uppercase tracking-[0.04em]">{col.title}</p>
            <ul className="mt-4 space-y-2.5">
              {col.links.map((l) => (
                <li key={l.label}>
                  <Link
                    href={l.href}
                    {...external(l.href)}
                    className="text-ink-2 hover:text-ink focus-visible:outline-signal rounded-sm text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
                  >
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Container>
      <Container>
        <div className="border-hair text-ink-4 flex flex-col gap-2 border-t py-6 text-xs sm:flex-row sm:items-center sm:justify-between">
          <span>© {new Date().getFullYear()} Workaio contributors. Released under the MIT License.</span>
          <span>v{SITE.version}</span>
        </div>
      </Container>
    </footer>
  );
}
