import { isActive } from "./nav";

// The More page's trays and the bar's pages (the approved redesign, owner,
// Dec 29): every built page, its short name and its picture, sorted into
// groups. A new page is one line here; a new topic is one tray. The brief's
// own registry of pillars stays in nav.ts, and trays-unit.spec.ts fails if a
// built pillar has no place here.

export type TrayPage = { id: string; name: string; href: string; art: string };
export type Tray = { name: string; pages: TrayPage[] };

const page = (id: string, name: string, href: string, art = id): TrayPage => ({ id, name, href, art: `/icons/pages/${art}.svg` });

export const TRAYS: Tray[] = [
  {
    name: "Every day",
    pages: [page("home", "Home", "/"), page("goals", "Goals", "/goals"), page("wags", "Wags", "/wags"), page("brief", "Brief", "/brief")],
  },
  { name: "Business", pages: [page("vent", "Ventures", "/ventures"), page("cap", "Capital", "/capital")] },
  { name: "Read", pages: [page("news", "News", "/news"), page("tech", "Tech Hub", "/tech")] },
  {
    name: "Sports",
    pages: [page("game", "Game Day", "/gameday"), page("sport", "Sports News", "/sports"), page("bet", "Betting", "/betting")],
  },
  {
    name: "Culture",
    pages: [
      page("scr", "Screening", "/screening"),
      page("ars", "Arsenal", "/arsenal"),
      page("look", "Lookbook", "/lookbook/rack"),
    ],
  },
];

export const TRAY_PAGES = TRAYS.flatMap((t) => t.pages);

/** The page a path belongs to. The Lookbook owns everything under /lookbook. */
export function pageAt(pathname: string): TrayPage | null {
  if (isActive(pathname, "/lookbook")) return TRAY_PAGES.find((p) => p.id === "look")!;
  return TRAY_PAGES.find((p) => isActive(pathname, p.href)) ?? null;
}

// ---- the owner's three pages on the bar (Wags and More are always there)

export const BAR_COOKIE = "vm-bar";
export const BAR_SIZE = 3;
export const DEFAULT_BAR = ["home", "goals", "vent"];

/** The cookie's page ids; anything that isn't three known pages is the default. */
export function parseBar(value: string | undefined | null): string[] {
  const ids = (value ?? "").split(".").filter((id) => id !== "wags" && TRAY_PAGES.some((p) => p.id === id));
  return new Set(ids).size === BAR_SIZE && ids.length === BAR_SIZE ? ids : DEFAULT_BAR;
}
