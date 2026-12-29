// A brief as a day, sunrise to night (the approved mock, owner, Dec 29). The
// worker writes sentences; this reads the few it knows into pictures, and
// keeps every line it doesn't know as words. Pure: unit-tested in
// e2e/brief-unit.spec.ts.

import type { BriefBody } from "./types";

export type Ticket = { tier: string; hit: number; missed: number; money: string; up: boolean };
export type Game = { league: string; away: string; home: string; time: string; tv: string | null; evening: boolean; /** Minutes into the day. */ at: number };

export type Step =
  | { kind: "move"; text: string; also: string[] }
  | { kind: "money"; tickets: Ticket[]; title: string; lines: string[] }
  | { kind: "papers"; lines: string[] }
  | { kind: "goals"; done: number; of: number; line: string | null }
  | { kind: "games"; part: "afternoon" | "evening"; title: string; games: Game[]; lines: string[] }
  | { kind: "word"; word: string; ref: string | null; line: string | null }
  | { kind: "film"; name: string | null; line: string }
  | { kind: "other"; title: string; lines: string[] };

const clean = (s: string) => {
  const t = s.replace(/^[A-Z][\w ]{0,20}(?: · |: )(?=\S)/, "").trim();
  return cap(t.replace(/([−–-])\$/g, "$1\u2060$"));
};

export function tickets(line: string): Ticket[] {
  return [...line.matchAll(/(Safer|Mid|Lotto cross-sport|Lotto) ([^(;]*?)\(([+−-]?)(\$[\d,.]+) paper\)/g)].map((m) => ({
    tier: m[1] === "Lotto cross-sport" ? "Lotto, mixed sports" : m[1],
    hit: Number(/(\d+) hit/.exec(m[2])?.[1] ?? 0),
    missed: Number(/(\d+) missed/.exec(m[2])?.[1] ?? 0),
    money: `${m[3] === "+" ? "+" : m[3] ? "−" : ""}${m[4]}`,
    up: m[3] === "+",
  }));
}

/** Each tier on its own, never added together. */
export function ticketTitle(t: readonly Ticket[]): string {
  const up = t.filter((x) => x.up).map((x) => x.tier.replace(", mixed sports", " mixed"));
  if (up.length === 0) return t.length > 1 ? "Nobody made money" : `${t[0]?.tier ?? "It"} lost`;
  const names = up.length > 1 ? `${up.slice(0, -1).join(", ")} and ${up.at(-1)}` : up[0];
  if (up.length === t.length) return `${names} made money`;
  return `${names} made money, the rest didn’t`;
}

const RANK = /^No\. \d+ /;

export function game(line: string): Game | null {
  const m = /^(\w[\w ]*): (.+?) (?:at|vs) (.+?), (\d{1,2}:\d{2}) (AM|PM)(?: on (.+?))?\.?$/.exec(line);
  if (!m) return null;
  const hour = (Number(m[4].split(":")[0]) % 12) + (m[5] === "PM" ? 12 : 0);
  return { league: m[1], away: m[2].replace(RANK, ""), home: m[3].replace(RANK, ""), time: m[4], tv: m[6] ?? null, evening: hour >= 17, at: hour * 60 + Number(m[4].split(":")[1]) };
}

const COUNT = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight"];
const many = (n: number, one: string) => `${COUNT[n] ?? n} ${one}${n === 1 ? "" : "s"}`;

/** The pick's name in "Pick: Dexter: Resurrection (on Paramount+), because …". */
export function filmName(line: string): string | null {
  const rest = line.replace(/^(?:[\w’' ]*\bpick(?: tonight)?|tonight): /i, "");
  if (rest === line) return null;
  return /^(.+?)(?: \(on | on (?=[A-Z])|, |\.$)/.exec(rest)?.[1] ?? null;
}

/** "Also waiting": the ventures the one move doesn't already name. */
function also(lines: readonly string[], move: string): string[] {
  return lines.map((l) => l.replace(/^Ventures · /, "")).filter((l) => {
    const name = l.split(":")[0];
    return !(name.length < 40 && l.includes(":") && move.includes(name));
  });
}

export function daySteps(body: BriefBody): Step[] {
  const by = new Map(body.sections.map((s) => [s.key, s]));
  const lines = (k: string) => by.get(k)?.lines ?? [];
  const out: Step[] = [{ kind: "move", text: body.one_move, also: also(lines("ventures"), body.one_move) }];

  const paid = lines("parlays_brief").flatMap(tickets);
  const cash = lines("capital").filter((l) => !(paid.length && /^Parlays/.test(l))).map((l) => clean(l.replace(/^Capital · /, "")));
  if (paid.length) out.push({ kind: "money", tickets: paid, title: ticketTitle(paid), lines: cash });
  else if (lines("parlays_brief").length || cash.length) {
    out.push({ kind: "money", tickets: [], title: lines("parlays_brief").length ? "No tickets settled" : "Your money", lines: [...lines("parlays_brief").map((l) => l.replace(/^Parlays \(paper\)[:,] /, "")).map(cap), ...cash] });
  }

  const papers = [...lines("feed"), ...lines("tech_brief")];
  if (papers.length) out.push({ kind: "papers", lines: papers });

  const goals = lines("goals");
  if (goals.length) {
    const n = /(\d+) of (\d+) done/.exec(goals[0]);
    out.push({ kind: "goals", done: n ? Number(n[1]) : 0, of: n && !(n[1] === "0" && /\b(none|no goals|nothing|empty)\b/i.test(goals[0])) ? Number(n[2]) : 0, line: goals[1] ?? (n ? null : clean(goals[0])) });
  }

  const slate = lines("sports_brief").map((l) => ({ l, g: game(l) }));
  const other = slate.filter((x) => !x.g).map((x) => x.l);
  const games = slate.flatMap((x) => x.g ?? []);
  const day = games.filter((g) => !g.evening).sort((a, b) => a.at - b.at);
  const night = games.filter((g) => g.evening).sort((a, b) => a.at - b.at);
  if (day.length) out.push({ kind: "games", part: "afternoon", title: `${many(day.length, "game")} this afternoon`, games: day, lines: night.length ? [] : other });

  for (const l of lines("arsenal_brief")) {
    const m = /Power Word: ([^.]+)\.\s*(?:Strongest reference: ([^.]+)\.)?\s*(.*)$/.exec(l);
    out.push(m ? { kind: "word", word: m[1], ref: m[2] ?? null, line: m[3] || null } : { kind: "other", title: "Arsenal", lines: [l] });
  }

  if (night.length || (other.length && !day.length)) {
    out.push({ kind: "games", part: "evening", title: night.length ? `${many(night.length, "game")} tonight` : "On today", games: night, lines: other });
  }
  for (const l of lines("screening_brief")) out.push({ kind: "film", name: filmName(l), line: l });

  const known = ["goals", "ventures", "capital", "parlays_brief", "feed", "tech_brief", "sports_brief", "arsenal_brief", "screening_brief"];
  for (const s of body.sections) if (!known.includes(s.key)) out.push({ kind: "other", title: s.title, lines: s.lines });
  return out;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

type Side = { loc?: string; nick?: string };
/** The slate's row for a game the brief named, by its two teams. */
export function findGame<T extends { tm?: [Side, Side] }>(rows: readonly T[], g: Pick<Game, "away" | "home">): T | null {
  const is = (s: Side, name: string) => [`${s.loc ?? ""} ${s.nick ?? ""}`.trim(), s.nick].includes(name);
  return rows.find((r) => r.tm && ((is(r.tm[0], g.away) && is(r.tm[1], g.home)) || (is(r.tm[1], g.away) && is(r.tm[0], g.home)))) ?? null;
}
