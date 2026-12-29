"use client";

import { CaretLeft } from "@phosphor-icons/react";
import Link from "next/link";
import { usePathname } from "next/navigation";

// Back to the closet from any Lookbook section (the redesign, owner, Dec 29):
// the front page holds the way into each. A page inside a section goes back to
// its section.

const SECTIONS = [
  ["/lookbook/rack", "The rack"], ["/lookbook/inspo", "Inspo"], ["/lookbook/fits", "Fits"], ["/lookbook/things", "Spaces and gear"],
] as const;

export function lookbookBack(path: string): { href: string; label: string } | null {
  if (path === "/lookbook" || path === "/lookbook/") return null;
  if (path.startsWith("/lookbook/build/")) return { href: "/lookbook/inspo", label: "Inspo" };
  const s = SECTIONS.find(([href]) => path.startsWith(`${href}/`));
  return s ? { href: s[0], label: s[1] } : { href: "/lookbook", label: "Lookbook" };
}

export function LookbookNav() {
  const back = lookbookBack(usePathname() ?? "/lookbook");
  if (!back) return null;
  return (
    <nav aria-label="Lookbook" data-testid="lookbook-back" className="look-back">
      <Link href={back.href}><CaretLeft aria-hidden size={16} />{back.label}</Link>
    </nav>
  );
}
