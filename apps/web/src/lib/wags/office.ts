// Wags's office (the approved mock, owner, Dec 29): what is on his big screen,
// the three things he opens with, and which screen a question calls for.
// Pure: unit-tested in e2e/wags-unit.spec.ts.

import { percent } from "@/lib/goals/city";
import { holdsSlot, type Goal } from "@/lib/goals/types";
import type { SlateRow } from "@/lib/gameday/slate";
import { startLabel } from "@/lib/gameday/slate";

import type { PageContext } from "./page-context";

export type Screen = "films" | "games" | "edges" | "goals" | "ventures";

export type Film = { name: string; href: string; poster: string; on: string | null };
export type Edge = { market: string; cost: number; worth: number };
export type Office = {
  move: string | null;
  games: SlateRow[];
  films: Film[];
  goals: { id: string; title: string; percent: number }[];
  ventures: { name: string; slug: string; moving: boolean }[];
};

export const EMPTY_OFFICE: Office = { move: null, games: [], films: [], goals: [], ventures: [] };

const ASKS: [Screen, RegExp][] = [
  ["edges", /\b(edges?|bets?|betting|parlays?|odds|kalshi|props?)\b/i],
  ["films", /\b(watch|movies?|films?|shows?|series|streaming)\b/i],
  ["ventures", /\b(ventures?|idea|start|startup|business|clients?|something new)\b/i],
  ["games", /\b(tonight|games?|playing|kickoff|nba|nfl|football|basketball|score)\b/i],
  ["goals", /\b(goals?|focus|due|week|today|to ?do)\b/i],
];
const BY_PILLAR: Partial<Record<NonNullable<PageContext["pillar"]>, Screen>> = {
  goals: "goals", ventures: "ventures", screening: "films", parlays: "edges", combos: "edges",
};

/** What goes up on the screen for a question; the page's own subject when it names none. */
export function screenFor(question: string | null, page: PageContext | null): Screen {
  return (question && ASKS.find(([, re]) => re.test(question))?.[0]) || (page?.pillar && BY_PILLAR[page.pillar]) || "goals";
}

export type Point = { screen: Screen; line: string; action: { label: string; href: string } };

const nick = (r: SlateRow, i: 0 | 1) => r.tm?.[i].nick ?? r.tm?.[i].loc ?? (i ? r.home : r.away) ?? "";

/** The things he opens with: today's one move, the night's game, something to watch. */
export function briefing(o: Office): Point[] {
  const out: Point[] = [];
  if (o.move) {
    const named = o.ventures.some((v) => o.move!.toLowerCase().includes(v.name.toLowerCase()));
    out.push({ screen: named ? "ventures" : "goals", line: o.move, action: { label: "Open the brief", href: "/brief" } });
  }
  const g = o.games[0];
  if (g) out.push({ screen: "games", line: `${nick(g, 0)} and ${nick(g, 1)}, ${startLabel(g)}. Keep it clear.`, action: { label: "Open the game", href: `/gameday/${g.id}` } });
  const f = o.films[0];
  if (f) out.push({ screen: "films", line: f.on ? `${f.name}, on ${f.on}. That's the one.` : `${f.name}. That's the one.`, action: { label: "Open it", href: f.href } });
  return out;
}

export const COUNT_WORD = ["", "One thing", "Two things", "Three things"] as const;

export function goalBars(goals: Goal[]): Office["goals"] {
  return goals.filter(holdsSlot).slice(0, 10).map((g) => ({ id: g.id, title: g.title, percent: percent(g) }));
}

/** ctx_consensus' best edges: `p` is always YES's chance, so a NO is worth the rest. */
export function edgesFrom(v: unknown): Edge[] {
  const rows = (v as { best_edges_tonight?: unknown } | null)?.best_edges_tonight;
  if (!Array.isArray(rows)) return [];
  return (rows as { market?: string; side?: string; p?: number | string; ask?: number | string; edge?: number | string }[])
    .filter((e) => e.market && Number(e.edge) > 0)
    .slice(0, 3)
    .map((e) => {
      const p = Number(e.p);
      return {
        market: e.side === "no" ? `No: ${e.market}` : e.market!,
        cost: Math.round(Number(e.ask) * 100),
        worth: Math.round((e.side === "no" ? 1 - p : p) * 100),
      };
    });
}
