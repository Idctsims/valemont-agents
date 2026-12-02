// Navigation registry: the sixteen pillars of docs/BUILD_BRIEF.md, in the
// brief's five groups, each marked built or not. The dock, the More sheet and
// the desktop rail all read this one list, and only built pages render: a
// pillar flips to `built: true` in the chat that ships it, and appears.

export type GroupKey = "command" | "culture" | "tech" | "sports" | "crypto";

export type NavPage = {
  label: string;
  href: string;
};

export type Pillar = {
  /** Position in the brief's site map, 1–16. */
  n: number;
  name: string;
  built: boolean;
  /** Where the pillar lives once built. */
  href: string;
  /** Pages inside the pillar that have their own route (Home holds Goals). */
  pages?: NavPage[];
};

export type NavGroup = {
  key: GroupKey;
  name: string;
  pillars: Pillar[];
};

export const NAV: NavGroup[] = [
  {
    key: "command",
    name: "Command",
    pillars: [
      {
        n: 1,
        name: "Home",
        built: true,
        href: "/",
        pages: [
          { label: "Goals", href: "/goals" },
          // Home's full feed (Chat 3 Phase 3 scope addition): Home keeps a
          // short For you; the tabs and category chips live here.
          { label: "News", href: "/news" },
          { label: "Morning brief", href: "/brief" },
        ],
      },
      { n: 2, name: "Wags", built: true, href: "/wags" },
      { n: 3, name: "Ventures HQ", built: true, href: "/ventures" },
      { n: 4, name: "Capital Tracker", built: true, href: "/capital" },
    ],
  },
  {
    key: "culture",
    name: "Culture",
    pillars: [
      // Built in Chat 5 Phase 1 (db/054).
      { n: 5, name: "The Arsenal", built: true, href: "/arsenal" },
      // Built in Chat 4 Phase 3 (db/051); the owner named the route /screening.
      { n: 6, name: "Screening Room", built: true, href: "/screening" },
      // Fit Lab (db/096-098). On the nav by the owner's call, Dec 1; it opens the
      // Rack (6.2, owner Q4), with Inspo and the size profile beside it.
      {
        n: 7,
        name: "The Lookbook",
        built: true,
        href: "/lookbook/rack",
        pages: [
          { label: "Fits", href: "/lookbook/fits" },
          { label: "Inspo", href: "/lookbook/inspo" },
          { label: "Spaces & Gear", href: "/lookbook/things" },
          { label: "Style DNA", href: "/lookbook/style" },
          { label: "Size profile", href: "/lookbook/profile" },
        ],
      },
    ],
  },
  {
    key: "tech",
    name: "Tech",
    // Built in Chat 4 Phase 1 (db/045); the owner named the route /tech.
    pillars: [{ n: 8, name: "Tech Hub", built: true, href: "/tech" }],
  },
  {
    key: "sports",
    name: "Sports",
    pillars: [
      { n: 9, name: "Sports News", built: true, href: "/sports" },
      // Built in Chat 7 Phase 3 (db/068); the owner named the route /gameday.
      { n: 10, name: "Game Day", built: true, href: "/gameday" },
      // Built in Chat 8 Phase 1 (db/071): the Board tab.
      { n: 11, name: "Betting", built: true, href: "/betting" },
      { n: 12, name: "Live Bet Tracker", built: false, href: "/live-tracker" },
    ],
  },
  {
    key: "crypto",
    name: "Crypto",
    pillars: [
      { n: 13, name: "Long-Term Home", built: false, href: "/long-term" },
      { n: 14, name: "Core Paper Bot", built: false, href: "/core-bot" },
      { n: 15, name: "Memecoin Paper Bot", built: false, href: "/memecoin-bot" },
      { n: 16, name: "Kalshi 15-Min BTC", built: false, href: "/btc-15" },
    ],
  },
];

/** Pages that keep the system running. Not pillars; always built. */
export const SYSTEM_PAGES: NavPage[] = [
  { label: "System health", href: "/settings/health" },
  { label: "Sources", href: "/settings/sources" },
  { label: "Feed profile", href: "/settings/feed" },
  // Fit Lab Phase 6.1 (db/096): the iPhone Shortcut's tokens and sends.
  { label: "Shortcut inbox", href: "/settings/inbox" },
  { label: "Phone setup", href: "/onboarding" },
  { label: "Design tokens", href: "/design" },
];

/** Every built page, grouped; groups with nothing built are left out. */
export function builtGroups(): { key: GroupKey; name: string; pages: NavPage[] }[] {
  return NAV.map((g) => ({
    key: g.key,
    name: g.name,
    pages: g.pillars
      .filter((p) => p.built)
      .flatMap((p) => [{ label: p.name, href: p.href }, ...(p.pages ?? [])]),
  })).filter((g) => g.pages.length > 0);
}

/** `/` is active only on itself; any other href also owns its subpaths. */
export function isActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}
