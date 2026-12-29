"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { UnitSwitch } from "@/components/betting/betting-store";

// /betting's sections on a green band across the top (the approved mock,
// design-mocks/betting-header-icons-mock.html): Board (and every game page under
// it), Props, Parlays, Record, My Bets (real money). The open tab is cut from the
// page below. The x / % switch sits under the band where a price is shown.

const Icon = ({ children }: { children: React.ReactNode }) => (
  <svg viewBox="0 0 32 32" aria-hidden className="tab-icon size-7.5 lg:size-7">{children}</svg>
);

const SCOREBOARD = (
  <Icon>
    <rect className="a" x="7" y="24" width="3" height="5" rx="1" /><rect className="a" x="22" y="24" width="3" height="5" rx="1" />
    <rect className="f" x="2" y="5" width="28" height="20" rx="3.5" />
    <path className="k" d="M6 11.5h6.5L8.8 20M19.5 11.5H26v8.5h-6.5M20.5 15.7H26" />
    <circle className="c" cx="16" cy="13.2" r="1.3" /><circle className="c" cx="16" cy="18.2" r="1.3" />
  </Icon>
);
const JERSEY = (
  <Icon>
    <path className="f" d="M11 3 4.2 6.3a2 2 0 0 0-1 2.5l2.1 5.3a1.2 1.2 0 0 0 1.7.6L8.5 14v13.5A1.5 1.5 0 0 0 10 29h12a1.5 1.5 0 0 0 1.5-1.5V14l1.5.7a1.2 1.2 0 0 0 1.7-.6l2.1-5.3a2 2 0 0 0-1-2.5L21 3c-.8 4.6-9.2 4.6-10 0Z" />
    <path className="s" d="M11 3c.8 4.6 9.2 4.6 10 0" />
    <path className="k" d="M10.8 14h4v4.2h-4v4.3h4.2M17.6 14h4v8.5h-4M18.2 18.2h3.4" />
  </Icon>
);
const LEGS = (
  <Icon>
    <path className="s" d="M7.5 7v18" />
    <circle className="a" cx="7.5" cy="6.5" r="4.5" /><circle className="a" cx="7.5" cy="16" r="4.5" /><circle className="f" cx="7.5" cy="25.5" r="4.5" />
    <path className="k t" d="m5.5 6.6 1.5 1.5 2.7-3M5.5 16.1l1.5 1.5 2.7-3" />
    <rect className="f" x="15" y="3.5" width="15" height="6" rx="2" /><rect className="f" x="15" y="13" width="15" height="6" rx="2" />
    <rect className="f" x="15" y="22.5" width="10" height="6" rx="2" />
  </Icon>
);
const TROPHY = (
  <Icon>
    <path className="s" d="M8.5 6.5H3.5V9a5 5 0 0 0 5.5 5M23.5 6.5h5V9a5 5 0 0 1-5.5 5" />
    <path className="f" d="M8 3h16v9.5a8 8 0 0 1-16 0Z" /><rect className="f" x="14.5" y="19" width="3" height="6" />
    <rect className="a" x="9.5" y="24.5" width="13" height="4.5" rx="1.5" />
    <path className="c" d="m16 6 1.5 3.1 3.4.5-2.5 2.4.6 3.4-3-1.6-3 1.6.6-3.4-2.5-2.4 3.4-.5Z" />
  </Icon>
);
const TICKET = (
  <Icon>
    <g transform="rotate(-12 16 16)">
      <path className="f" d="M4 7.5h24A1.5 1.5 0 0 1 29.5 9v3.7a3.4 3.4 0 0 0 0 6.6V23a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 23v-3.7a3.4 3.4 0 0 0 0-6.6V9A1.5 1.5 0 0 1 4 7.5Z" />
      <path className="k t" strokeDasharray="1.6 2.3" d="M21.8 8.5v15" />
      <path className="k" d="M15.7 12.6c-.7-.9-1.7-1.2-2.9-1.2-1.7 0-2.9.8-2.9 2.2 0 3 6 1.5 6 4.6 0 1.5-1.3 2.4-3.1 2.4-1.3 0-2.5-.5-3.2-1.4M12.8 9.8v12.4" />
    </g>
  </Icon>
);

const SECTIONS = [
  { key: "board", label: "Board", href: "/betting", icon: SCOREBOARD },
  { key: "props", label: "Props", href: "/betting/props", icon: JERSEY },
  { key: "parlays", label: "Parlays", href: "/betting/parlays", icon: LEGS },
  { key: "record", label: "Record", href: "/betting/record", icon: TROPHY },
  { key: "mybets", label: "My Bets", href: "/betting/mybets", icon: TICKET },
] as const;

function current(path: string): string {
  if (path.startsWith("/betting/parlays") || path.startsWith("/betting/today")) return "parlays";
  if (path.startsWith("/betting/record")) return "record";
  if (path.startsWith("/betting/props")) return "props";
  if (path.startsWith("/betting/mybets")) return "mybets";
  return "board";
}

/** Where the x / % switch changes something. */
const PRICED = new Set(["board", "props"]);

export function BettingNav() {
  const on = current(usePathname() ?? "/betting");
  return (
    <div className="mb-5 lg:mb-9">
      {/* Up over the page's own top padding, to meet the header. */}
      <div className="band-bleed -mt-8 pt-2.5 lg:-mt-16 lg:pt-3.5">
        <nav aria-label="Betting sections" className="-mx-2 flex lg:-mx-4 lg:gap-1.5">
          {SECTIONS.map((s) => (
            <Link key={s.key} href={s.href} data-testid={`betting-tab-${s.key}`} aria-current={on === s.key ? "page" : undefined}
                  className={`flex min-h-17.5 min-w-0 flex-1 flex-col items-center justify-center gap-1 whitespace-nowrap rounded-tab text-tab lg:min-h-15 lg:flex-none lg:flex-row lg:gap-2.5 lg:px-6 lg:text-lg ${
                    on === s.key ? "tab-open font-semibold text-text" : "font-medium text-on-accent-soft transition-colors hover:text-on-accent focus-visible:-outline-offset-2"}`}>
              {s.icon}
              {s.label}
            </Link>
          ))}
        </nav>
      </div>
      {PRICED.has(on) && <div className="mt-4 flex justify-end"><UnitSwitch /></div>}
    </div>
  );
}
