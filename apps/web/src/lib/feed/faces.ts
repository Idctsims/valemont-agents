// The faces across the top of Sports News (the approved mock, owner, Dec 29):
// who the owner follows most closely. Pure: unit-tested.

export type Face = { id: number; name: string; short: string; img: string | null; logo: boolean; hue: number; count: number; words: string[] };

type Known = { short: string; img: string; hue: number; logo?: boolean };
const espn = (path: string) => `https://a.espncdn.com/i/${path}.png`;

/** ESPN's own pictures, checked by id (Dec 29). Anyone else shows an initial. */
const KNOWN: Record<string, Known> = {
  "Alabama Crimson Tide": { short: "Alabama", img: espn("teamlogos/ncaa/500-dark/333"), hue: 5, logo: true },
  "LeBron James": { short: "LeBron", img: espn("headshots/nba/players/full/1966"), hue: 1 },
  "Lewis Hamilton": { short: "Hamilton", img: espn("headshots/rpm/players/full/868"), hue: 2 },
  "Charles Leclerc": { short: "Leclerc", img: espn("headshots/rpm/players/full/5498"), hue: 5 },
  "Scottie Scheffler": { short: "Scheffler", img: espn("headshots/golf/players/full/9478"), hue: 0 },
  "Brooks Koepka": { short: "Koepka", img: espn("headshots/golf/players/full/6798"), hue: 4 },
};

const title = (s: string) => s.replace(/(^|[\s-])\p{L}/gu, (c) => c.toUpperCase());
const first = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Every way a story's list of names may spell this one. Whole names only, so
 * "Hamilton" never finds Kyle Hamilton. */
export function spellings(name: string, aliases: readonly string[]): string[] {
  return [...new Set([name, ...aliases.flatMap((a) => [title(a), first(a)])])].filter((s) => !/[{},"\\]/.test(s));
}

export function facesOf(
  follows: readonly { id: number; name: string; aliases: readonly string[] | null }[],
  recent: readonly { entities: readonly string[] | null }[],
): Face[] {
  return follows.map((f) => {
    const words = spellings(f.name, f.aliases ?? []);
    const known = KNOWN[f.name];
    return {
      id: f.id, name: f.name, words,
      short: known?.short ?? f.name.split(" ").at(-1)!,
      img: known?.img ?? null, logo: known?.logo ?? false, hue: known?.hue ?? f.id % 7,
      count: recent.filter((r) => r.entities?.some((e) => words.includes(e))).length,
    };
  });
}

/** `?who=` as one of the faces; anything else is nobody. */
export function whoFromParam(raw: string | string[] | undefined, faces: readonly Face[]): Face | null {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return faces.find((f) => String(f.id) === v) ?? null;
}
