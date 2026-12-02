"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// The Lookbook's sections (the approved mock's tab rail, Dec 1): the Rack
// (and a piece's page), Inspo (and an image's page, and a build from it),
// Fits (and the board), Style DNA, Size profile. The open one is the indigo pill.

const SECTIONS = [
  { key: "rack", label: "Rack", href: "/lookbook/rack" },
  { key: "inspo", label: "Inspo", href: "/lookbook/inspo" },
  { key: "fits", label: "Fits", href: "/lookbook/fits" },
  { key: "things", label: "Spaces & Gear", href: "/lookbook/things" },
  { key: "style", label: "Style DNA", href: "/lookbook/style" },
  { key: "profile", label: "Sizes", href: "/lookbook/profile" },
] as const;

export function lookbookSection(path: string): string {
  if (path.startsWith("/lookbook/inspo") || path.startsWith("/lookbook/build")) return "inspo";
  if (path.startsWith("/lookbook/fits")) return "fits";
  if (path.startsWith("/lookbook/things")) return "things";
  if (path.startsWith("/lookbook/style")) return "style";
  if (path.startsWith("/lookbook/profile")) return "profile";
  return "rack";
}

export function LookbookNav() {
  const on = lookbookSection(usePathname() ?? "/lookbook/rack");
  return (
    <nav aria-label="Lookbook" data-testid="lookbook-nav"
         className="scroll-row -mx-1 mb-6 flex gap-1 overflow-x-auto border-b border-border px-1 pb-3">
      {SECTIONS.map((s) => (
        <Link key={s.key} href={s.href} data-testid={`lookbook-tab-${s.key}`} aria-current={on === s.key ? "page" : undefined}
              className={`tap inline-flex shrink-0 items-center rounded-pill px-4 text-base transition-colors ${
                on === s.key ? "bg-accent text-on-accent" : "text-text-muted hover:bg-surface-2 hover:text-text"}`}>
          {s.label}
        </Link>
      ))}
    </nav>
  );
}
