// Home's sky, worked out (the approved mock, owner, Dec 29): where the sun,
// a game and the clock sit on the day's arc, how much of each sky shows at an
// hour, and which events make the arc. Pure: unit-tested in
// e2e/home-unit.spec.ts. Hours are Chicago's, counted past midnight (25.5 is
// 1:30 in the morning, still tonight).

import { compareInDay, isLive, startLabel, tvLabel, type SlateRow } from "@/lib/gameday/slate";

export const FIRST = 9;
export const LAST = 24;
const TZ = "America/Chicago";

/** An instant as an hour of the owner's day; before 5 in the morning it is still last night. */
export function hourAt(ms: number): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(ms))
      .map((x) => [x.type, x.value]),
  );
  const h = Number(p.hour) + Number(p.minute) / 60;
  return h < 5 ? h + 24 : h;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Percent from the left, and from the top, on the arc. */
export function onArc(hour: number): { x: number; y: number } {
  const f = clamp((hour - FIRST) / (LAST - FIRST), 0, 1);
  return { x: f * 100, y: 74 - 172 * f * (1 - f) };
}

/** The six skies and the hour each is at its fullest. */
export const SKIES = [
  { key: "dawn", at: 6 },
  { key: "morning", at: 9 },
  { key: "noon", at: 14 },
  { key: "sunset", at: 17 },
  { key: "dusk", at: 18.2 },
  { key: "evening", at: 20 },
  { key: "night", at: 24 },
] as const;

/** The two skies an hour sits between, and how far into the second it is. */
export function skyAt(hour: number): { under: string; over: string; mix: number } {
  const i = SKIES.findIndex((s) => s.at >= hour);
  if (i === -1) return { under: "night", over: "night", mix: 1 };
  if (i === 0) return { under: "dawn", over: "dawn", mix: 1 };
  const a = SKIES[i - 1];
  const b = SKIES[i];
  return { under: a.key, over: b.key, mix: (hour - a.at) / (b.at - a.at) };
}

/** The windows light up from late afternoon. */
export const litAt = (hour: number) => clamp((hour - 16.8) / 1.6, 0, 1);

export type Side = { name: string; logo?: string; color?: string };
export type SkyEvent = {
  key: string;
  hour: number;
  /** Rows up, when others start at about the same time. */
  lift: number;
  title: string;
  line: string;
  href: string;
  game?: SlateRow;
  poster?: string;
};

export const GAMES_ON_ARC = 5;
const CLOSE = 1.1;

/** The night's games worth a place on the arc: the slate's own order, two faces each, a set time. */
export function skyGames(rows: readonly SlateRow[], day: string): SlateRow[] {
  return rows
    .filter((r) => (r.day === day || isLive(r)) && r.tm && !r.tbd && r.status !== "canceled" && r.status !== "postponed")
    .sort(compareInDay)
    .slice(0, GAMES_ON_ARC);
}

/** Every event on the arc in time order, each lifted clear of the ones beside it. */
export function lay(events: Omit<SkyEvent, "lift">[]): SkyEvent[] {
  const out: SkyEvent[] = [];
  for (const e of [...events].sort((a, b) => a.hour - b.hour)) {
    const taken = out.filter((o) => e.hour - o.hour < CLOSE).map((o) => o.lift);
    let lift = 0;
    while (taken.includes(lift)) lift++;
    out.push({ ...e, lift });
  }
  return out;
}

const place = (r: SlateRow, i: 0 | 1) => r.tm?.[i].loc ?? r.tm?.[i].nick ?? (i ? r.home : r.away) ?? "";

export function gameTitle(r: SlateRow): string {
  return `${place(r, 0)} ${r.neutral ? "vs" : "at"} ${place(r, 1)}`;
}

export function gameLine(r: SlateRow): string {
  return r.tv?.length ? `${startLabel(r)} on ${tvLabel(r.tv.slice(0, 1))}` : startLabel(r);
}

/** "Oregon by 3", "All square"; null before there is a score. */
export function margin(r: SlateRow): string | null {
  const a = Number(r.score?.away);
  const h = Number(r.score?.home);
  if (r.score?.away == null || r.score?.home == null || Number.isNaN(a) || Number.isNaN(h)) return null;
  if (a === h) return "All square";
  const over = r.status === "final";
  return `${place(r, a > h ? 0 : 1)} ${over ? "won by" : "by"} ${Math.abs(a - h)}`;
}

/** "Next, in 2 hr 5 min"; "Next, in 40 min". */
export function until(from: number, to: number): string {
  const m = Math.max(1, Math.round((to - from) * 60));
  const h = Math.floor(m / 60);
  return [h ? `${h} hr` : "", m % 60 ? `${m % 60} min` : ""].filter(Boolean).join(" ");
}

/** The wall's three arrangements. */
export type Part = "morning" | "afternoon" | "night";
export const partAt = (hour: number): Part => (hour < 12 ? "morning" : hour < 18.6 ? "afternoon" : "night");

/** "5:36 PM" for an hour of the day. */
export function clockWords(hour: number): string {
  const m = Math.round(hour * 60) % 1440;
  const h = Math.floor(m / 60);
  return `${((h + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
