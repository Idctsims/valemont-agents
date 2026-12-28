"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { UnitSwitch } from "@/components/betting/betting-store";

// /betting's sections (the approved mock's top bar): Board (and every game
// page under it), Props (owner, Nov 25), Parlays (was Today; Phase 4.5), Record,
// My Bets (owner, Dec 28: real money); and the x / % switch beside them.

const SECTIONS = [
  { key: "board", label: "Board", href: "/betting" },
  { key: "props", label: "Props", href: "/betting/props" },
  { key: "parlays", label: "Parlays", href: "/betting/parlays" },
  { key: "record", label: "Record", href: "/betting/record" },
  { key: "mybets", label: "My Bets", href: "/betting/mybets" },
] as const;

function current(path: string): string {
  if (path.startsWith("/betting/parlays") || path.startsWith("/betting/today")) return "parlays";
  if (path.startsWith("/betting/record")) return "record";
  if (path.startsWith("/betting/props")) return "props";
  if (path.startsWith("/betting/mybets")) return "mybets";
  return "board";
}

// Where the x / % switch changes something. Elsewhere it leaves the phone, so five tabs fit.
const PRICED = new Set(["board", "props"]);

export function BettingNav() {
  const on = current(usePathname() ?? "/betting");
  return (
    <div className="mb-6 flex items-end justify-between gap-1 border-b border-border sm:gap-4">
      <nav aria-label="Betting sections" className="flex min-w-0 gap-2 overflow-x-auto sm:gap-6">
        {SECTIONS.map((s) => (
          <Link key={s.key} href={s.href} data-testid={`betting-tab-${s.key}`} aria-current={on === s.key ? "page" : undefined}
                className={`tap inline-flex shrink-0 items-center whitespace-nowrap border-b-2 text-sm sm:text-base transition-colors ${
                  on === s.key ? "border-accent-ink text-text" : "border-transparent text-text-muted hover:text-text"}`}>
            {s.label}
          </Link>
        ))}
      </nav>
      <div className={`shrink-0 pb-1.5 ${PRICED.has(on) ? "" : "hidden sm:block"}`}><UnitSwitch /></div>
    </div>
  );
}
