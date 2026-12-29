// The star on each half of a Game Day poster (the approved mock, owner, Dec
// 29): the player ESPN's scoreboard lists as a team's leader. Pure: no I/O
// (star-data.ts reads ESPN; components/gameday/use-stars.ts asks for them).

type J = Record<string, unknown>;

/** A player: name, one plain line about them, and ESPN's headshot key ("nba/3157465"). */
export type Star = { n: string; l: string; p: string };
/** ESPN event id → [away, home]. */
export type Stars = Record<string, [Star | null, Star | null]>;

/** The leagues whose ESPN scoreboard names each team's leaders, with the query that lists every game. */
export const STAR_LEAGUES: Readonly<Record<string, { path: string; query: string }>> = {
  cfb: { path: "football/college-football", query: "&groups=80" },
  nfl: { path: "football/nfl", query: "" },
  nba: { path: "basketball/nba", query: "" },
  nhl: { path: "hockey/nhl", query: "" },
  mcbb: { path: "basketball/mens-college-basketball", query: "&groups=50&limit=300" },
};

const FACE = /^https:\/\/a\.espncdn\.com\/i\/headshots\/([a-z-]+)\/players\/full\/(\d+)\.png$/;

/** ESPN's headshot as its key: "nba/3157465"; null for any other picture. */
export function faceKey(url: string): string | null {
  const m = FACE.exec(url);
  return m ? `${m[1]}/${m[2]}` : null;
}

export function faceUrl(p: string): string {
  const [sport, id] = p.split("/");
  return `https://a.espncdn.com/combiner/i?img=/i/headshots/${sport}/players/full/${id}.png&w=440&h=320`;
}

const arr = (v: unknown): J[] => (Array.isArray(v) ? v.filter((x): x is J => !!x && typeof x === "object") : []);
const obj = (v: unknown): J => (v && typeof v === "object" ? (v as J) : {});
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

/** Which leader stands for a team, best first. */
const ORDER = ["passing", "pointsPerGame", "goals", "points", "rushing", "receiving"];
const order = (name: string) => ORDER.findIndex((o) => (o === "points" || o === "goals" ? name === o : name.startsWith(o)));

/** "70/118, 812 YDS, 6 TD" passing → "812 passing yards"; null for a line this doesn't know. */
export function starLine(name: string, value: string): string | null {
  const yards = /([\d,]+) YDS/.exec(value)?.[1];
  const kind = /^(passing|rushing|receiving)/.exec(name)?.[1];
  if (kind) return yards ? `${Number(yards.replace(/,/g, "")).toLocaleString("en-US")} ${kind} yards` : null;
  if (!/^[\d.]+$/.test(value)) return null;
  if (name === "pointsPerGame") return `${value} points a game`;
  if (name === "points" || name === "goals") return `${value} ${value === "1" ? name.slice(0, -1) : name}`;
  return null;
}

/** The best leader with a face and a line this can say plainly. */
export function pickStar(leaders: unknown): Star | null {
  const all = arr(leaders).filter((l) => order(str(l.name)) >= 0).sort((a, b) => order(str(a.name)) - order(str(b.name)));
  for (const l of all) {
    const top = arr(l.leaders)[0];
    const who = obj(top?.athlete);
    const shot = str(who.headshot) || str(obj(who.headshot).href);
    const face = FACE.exec(shot);
    const line = starLine(str(l.name), str(top?.displayValue));
    if (face && line && str(who.displayName)) return { n: str(who.displayName), l: line, p: `${face[1]}/${face[2]}` };
  }
  return null;
}

/** A scoreboard's games, and those in play or over whose stars it leaves out (football drops them at kickoff). */
export function parseStars(raw: unknown): { stars: Stars; missing: string[] } {
  const stars: Stars = {};
  const missing: string[] = [];
  for (const e of arr(obj(raw).events)) {
    const id = str(e.id);
    const comp = arr(e.competitions)[0];
    if (!/^\d+$/.test(id) || !comp) continue;
    const side = (s: string) => pickStar(arr(comp.competitors).find((c) => c.homeAway === s)?.leaders);
    const [a, h] = [side("away"), side("home")];
    if (a || h) stars[id] = [a, h];
    const state = str(obj(obj(e.status).type).state);
    if ((!a || !h) && (state === "in" || state === "post")) missing.push(id);
  }
  return { stars, missing };
}

/** One game's summary, for a game the scoreboard left out. */
export function parseSummaryStars(raw: unknown): [Star | null, Star | null] {
  const comp = arr(obj(obj(raw).header).competitions)[0];
  const side = (s: string) => {
    const id = str(obj(arr(comp?.competitors).find((c) => c.homeAway === s)?.team).id);
    return id ? pickStar(arr(obj(raw).leaders).find((t) => str(obj(t.team).id) === id)?.leaders) : null;
  };
  return [side("away"), side("home")];
}
