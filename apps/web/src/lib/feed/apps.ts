import { starCount, whenWords, type FeedStory, type RepoInfo } from "./types";

// Tech Hub's shelf (the approved mock, owner, Dec 29): the worker's tech
// sources grouped into the apps the owner knows, and the plain words a story
// is shown with. Pure: e2e/tech-apps-unit.spec.ts.

export type TechApp = "claude" | "openai" | "vercel" | "supabase" | "github" | "hn" | "cursor";

/** `owner`: the GitHub account whose picture is the icon. `sources`: sources.name. */
type App = { key: TechApp; name: string; owner: string | null; sources: readonly string[] };

export const APPS: readonly App[] = [
  {
    key: "claude", name: "Claude", owner: "anthropics",
    sources: [
      "Anthropic", "Anthropic (feed mirror)", "Claude blog", "Claude Platform release notes", "Claude apps release notes",
      "Claude Code releases", "Anthropic Python SDK releases", "Model Context Protocol blog", "MCP specification releases",
    ],
  },
  {
    key: "openai", name: "OpenAI", owner: "openai",
    sources: ["OpenAI", "OpenAI API changelog", "OpenAI Developer Community", "OpenAI Python SDK releases", "ChatGPT release notes"],
  },
  { key: "vercel", name: "Vercel", owner: "vercel", sources: ["Vercel", "Next.js"] },
  { key: "supabase", name: "Supabase", owner: "supabase", sources: ["Supabase blog", "Supabase changelog"] },
  { key: "github", name: "GitHub", owner: null, sources: ["GitHub"] },
  { key: "hn", name: "Hacker News", owner: null, sources: ["Hacker News", "Show HN"] },
  { key: "cursor", name: "Cursor", owner: "cursor", sources: ["Cursor"] },
];

export const appOf = (sourceName: string): App | null => APPS.find((a) => a.sources.includes(sourceName)) ?? null;

/** `?app=` as an app; anything else is the whole shelf. */
export function appFromParam(raw: string | string[] | undefined): App | null {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return APPS.find((a) => a.key === v) ?? null;
}

/** The apps on the shelf: Cursor only when it has something new. */
export function shelfApps(fresh: Partial<Record<TechApp, number>>, open: TechApp | null): App[] {
  return APPS.filter((a) => a.key !== "cursor" || a.key === open || (fresh[a.key] ?? 0) > 0);
}

/** How many stories each app has, from a list of source names. */
export function countApps(sources: readonly string[]): Partial<Record<TechApp, number>> {
  const n: Partial<Record<TechApp, number>> = {};
  for (const s of sources) {
    const a = appOf(s);
    if (a) n[a.key] = (n[a.key] ?? 0) + 1;
  }
  return n;
}

/** The account a repo belongs to, for its picture; null when it isn't one. */
export function repoOwner(repo: Pick<RepoInfo, "fullName">): string | null {
  const o = repo.fullName.split("/")[0];
  return isOwnerName(o) ? o : null;
}
export const isOwnerName = (s: string) => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(s);

/** A story's name in plain words: a repo's own name, and a bare version
 * number with the product it belongs to. */
export function techTitle(s: Pick<FeedStory, "title" | "sourceName" | "repo">): string {
  if (s.repo) return s.repo.fullName.split("/").slice(1).join("/") || s.repo.fullName;
  const v = /^v?(\d+\.\d+[\w.-]*)$/.exec(s.title.trim());
  if (v) return `${s.sourceName.replace(/ (specification )?releases$/, "")} ${v[1]}`;
  return s.title.replace(/^Show HN:\s*/i, "");
}

/** Who a story is from, as the owner would say it. */
export function techFrom(s: Pick<FeedStory, "sourceName" | "repo">): string {
  if (s.repo) return `${s.repo.fullName.split("/")[0]} on GitHub`;
  return s.sourceName === "Cursor" ? "Cursor" : (appOf(s.sourceName)?.name ?? s.sourceName);
}

/** A repo's new stars in a few words. Only a measured count is stated flatly:
 * every estimate says "about". Null when there is no count. */
export function newStars(r: Pick<RepoInfo, "stars7d" | "stars7dSource">): { count: string; label: string } | null {
  if (r.stars7d === null || r.stars7dSource === null) return null;
  const n = starCount(Math.abs(r.stars7d));
  if (r.stars7dSource === "measured") return { count: `${r.stars7d < 0 ? "−" : "+"}${n}`, label: "stars this week" };
  if (r.stars7dSource === "since_created") return { count: n, label: "stars since it started" };
  return { count: `about ${n}`, label: r.stars7dSource === "age_average" ? "stars in a usual week" : "new stars this week" };
}

/** The small line under a story: where from and when, or a repo's stars. */
export function techLine(s: FeedStory, now: number): string {
  if (s.repo) {
    const n = newStars(s.repo);
    if (n) return `${n.count} ${n.label}`;
    return s.repo.stars === null ? techFrom(s) : `${starCount(s.repo.stars)} stars`;
  }
  return `${techFrom(s)}, ${whenWords(s.publishedAt, s.publishedPrecision, now)}`;
}

/** Why it's for the owner; the worker's "General interest." is no reason. */
export function techWhy(s: Pick<FeedStory, "whyItMatters">): string | null {
  const w = s.whyItMatters?.trim();
  return w && !/^general interest\.?$/i.test(w) ? w : null;
}

/** Sites whose preview picture is a stock card or a login wall: the app's own icon reads better. */
const PLAIN = /(^|\.)(github\.com|twitter\.com|x\.com|ycombinator\.com|reddit\.com)$/;
export const hasPhoto = (url: string) => URL.canParse(url) && !PLAIN.test(new URL(url).hostname);

const FREE = /\$[\d.,]+\s?[km]?\b[^.]{0,40}\bcredits?\b|\bfree\b[^.]{0,30}\bcredits?\b|\bcredits?\b[^.]{0,30}\bfree\b/i;
/** An official story offering free credits: the banner. */
export const offersCredits = (s: FeedStory) => s.official && FREE.test(`${s.title}. ${s.summary ?? ""}`);

export type Shelf = { hero: FeedStory | null; prize: FeedStory | null; landed: FeedStory[]; tries: FeedStory[]; talk: FeedStory[] };

/** The front of the shelf. `ranked`: For you, in its order. `official`: the
 * companies' own news, newest first. A story shows once. */
export function shelf(ranked: readonly FeedStory[], official: readonly FeedStory[], now: number): Shelf {
  const recent = official.filter((s) => now - Date.parse(s.publishedAt) < 14 * 86_400_000);
  const prize = recent.find(offersCredits) ?? null;
  const rest = recent.filter((s) => s.id !== prize?.id);
  const hero = rest.find((s) => s.summary && hasPhoto(s.url)) ?? rest[0] ?? ranked.find((s) => !s.repo && s.id !== prize?.id) ?? null;
  const used = new Set([hero?.id, prize?.id]);
  const open = ranked.filter((s) => !used.has(s.id));
  const repos = open.filter((s) => s.repo);
  return {
    hero, prize,
    landed: rest.filter((s) => s.id !== hero?.id).slice(0, 6),
    tries: [...repos.filter(techWhy), ...repos.filter((s) => !techWhy(s))].slice(0, 3),
    talk: open.filter((s) => !s.repo && !s.official).slice(0, 8),
  };
}
