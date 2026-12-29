// The Goals skyline, worked out (the approved mock, owner, Dec 29): how many
// windows a goal lights, what it is about, a daily's streak, and what to
// suggest. Pure: unit-tested in e2e/goals-city-unit.spec.ts.

import { addDays, weekStart, type Area } from "./period";
import { holdsSlot, type Goal } from "./types";

/** What a goal or a daily is about, from its own words. */
export type Kind =
  | "move" | "journal" | "water" | "read" | "stretch"
  | "money" | "network" | "send" | "paper" | "call" | "deal" | "picture" | "people" | "build" | "health" | "home" | "other";

const WORDS: [Kind, RegExp][] = [
  ["stretch", /\b(stretch\w*|yoga|mobility)\b/i],
  ["move", /\b(treadmill|gym|work ?-?outs?|run|running|runs|lift|lifts|lifting|cardio|walks?|walking|steps|exercise|train|training)\b/i],
  ["journal", /\b(journal\w*|diary|reflect)\b/i],
  ["water", /\b(water|hydrate)\b/i],
  ["read", /\b(read|reading|books?|pages|chapters?)\b/i],
  ["network", /\b(linkedin|connections?|network\w*)\b/i],
  ["money", /\$|\b(savings?|save|invest\w*|budget|pay off|debt)\b/i],
  ["people", /\b(family|friends?|dinner|mom|dad|birthday)\b/i],
  ["call", /\b(call|calls|phone)\b/i],
  ["deal", /\b(sign|signed|deal|partner\w*|contract|lender)\b/i],
  ["paper", /\b(submit|file|filing|application|apply|paperwork|permit\w*|write|draft)\b/i],
  ["send", /\b(send|email|pitch|reach out)\b/i],
  ["picture", /\b(renders?|renderers?|design\w*|photos?|logo)\b/i],
];
const BY_AREA: Record<Area, Kind> = { business: "build", money: "money", health: "health", people: "people", personal: "home" };

export function kindOf(title: string, area: Area | null = null): Kind {
  return WORDS.find(([, re]) => re.test(title))?.[0] ?? (area ? BY_AREA[area] : "other");
}

/** "Gym 4 times" is 4, "Save $800" is 800; a time, a date or a year is not a count. */
export function targetFrom(title: string): number {
  for (const m of title.matchAll(/(\b(?:by|at|before|after|until|week|day|chapter|q|no\.?|#)\s*)?\$?(\d[\d,]*)(?!\s*(?:am|pm|:|\/|th\b|st\b|nd\b|rd\b|%|\d))/gi)) {
    const n = Number(m[2].replace(/,/g, ""));
    const year = n >= 1990 && n <= 2100 && !m[0].includes("$");
    if (!m[1] && !year && n >= 2 && n <= 1_000_000) return n;
  }
  return 1;
}

export const isDone = (g: Goal) => g.status === "done";

/** Whole-number percent of the way there. */
export function percent(g: Goal): number {
  return isDone(g) ? 100 : Math.floor((g.progress / g.target) * 100);
}

/** How much one tap adds: 1 for a handful, a round step for a big number. */
export function stepOf(target: number): number {
  if (target <= 20) return 1;
  if (target <= 100) return 5;
  const rough = target / 10;
  const unit = 10 ** Math.floor(Math.log10(rough));
  return Math.round(rough / unit) * unit;
}

const num = (g: Goal, n: number) => `${g.title.includes("$") ? "$" : ""}${n.toLocaleString("en-US")}`;
export const amount = num;

export function statusText(g: Goal): string {
  if (isDone(g)) return "Done";
  if (g.target === 1) return "Not started";
  return `${num(g, g.progress)} of ${num(g, g.target)}`;
}

/** A building's floors: taller for a bigger count, and never the same row twice. */
export function floorsOf(g: Goal): number {
  let h = 0;
  for (const c of g.id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return g.target > 1 ? Math.min(10, 7 + (h % 4)) : 4 + (h % 4);
}

/** Lit windows, from the ground up. A goal under way always shows at least one. */
export function litOf(g: Goal, windows: number): number {
  if (isDone(g)) return windows;
  const n = Math.floor((g.progress / g.target) * windows);
  return g.progress > 0 ? Math.max(1, n) : 0;
}

export type Daily = { id: string; title: string; created_at: string; pending?: boolean };
export type Check = { daily_id: string; day: string };

/** Days in a row up to today, or up to yesterday while today is still open. */
export function streak(days: ReadonlySet<string>, today: string): number {
  let d = days.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (days.has(d)) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}

/** Monday to Sunday of this week, ticked or not. */
export function weekDots(days: ReadonlySet<string>, today: string): { day: string; on: boolean; today: boolean }[] {
  const monday = weekStart(today);
  return Array.from({ length: 7 }, (_, i) => {
    const day = addDays(monday, i);
    return { day, on: days.has(day), today: day === today };
  });
}

/** This week's counted goal a daily adds to: the same kind of thing, still counting. */
export function countsToward(title: string, week: Goal[], on = true): Goal | null {
  const kind = kindOf(title);
  if (!["move", "journal", "water", "read", "stretch"].includes(kind)) return null;
  return (
    week.find((g) => holdsSlot(g) && g.target > 1 && kindOf(g.title) === kind && (on ? g.progress < g.target : g.progress > 0)) ?? null
  );
}

export const DAILY_IDEAS = ["Journal", "Treadmill", "Drink water", "Read 10 pages", "Stretch", "Lights out by 11"];

export type Idea = { title: string; why: string; area: Area | null; ventureId: string | null };

/** Real ones only: each venture's own next step, then what got done last week. */
export function ideas(
  ventures: { id: string; name: string; next_action: string | null }[],
  lastWeek: Goal[],
  have: Goal[],
): Idea[] {
  const taken = new Set(have.map((g) => g.title.toLowerCase()));
  const out: Idea[] = [
    ...ventures
      .filter((v) => v.next_action)
      .map((v) => ({ title: v.next_action!.slice(0, 200), why: `Next step for ${v.name}`, area: "business" as const, ventureId: v.id })),
    ...lastWeek.filter((g) => g.status === "done").map((g) => ({ title: g.title, why: "You did it last week", area: g.area, ventureId: g.venture_id })),
  ];
  return out.filter((i) => !taken.has(i.title.toLowerCase()) && taken.add(i.title.toLowerCase())).slice(0, 6);
}

const localMonth = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit" });

/** The year's finished goals by month, January first. */
export function byMonth(done: Goal[], year: number): Goal[][] {
  const out: Goal[][] = Array.from({ length: 12 }, () => []);
  for (const g of done) {
    if (!g.completed_at || g.moved) continue;
    const [y, m] = localMonth.format(new Date(g.completed_at)).split("-").map(Number);
    if (y === year) out[m - 1].push(g);
  }
  for (const m of out) m.sort((a, b) => b.completed_at!.localeCompare(a.completed_at!));
  return out;
}
