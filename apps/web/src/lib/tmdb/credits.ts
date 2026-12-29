// Who made a title and how long it runs, from a TMDB details object (the
// Letterboxd-style title page, owner 2026-11-22; docs/screening.md §9).
// Pure: no token, safe anywhere.

type Raw = Record<string, unknown>;

/** "Directed by" a film's directors (at most two) or "Created by" a series' creators; null when TMDB has none. */
export function makersOf(kind: "movie" | "tv", r: Raw): { label: string; names: string[] } | null {
  const names = (rows: unknown, pick: (x: Raw) => boolean) =>
    [...new Set((Array.isArray(rows) ? rows : [])
      .filter((x): x is Raw => !!x && typeof x === "object" && pick(x as Raw))
      .map((x) => String(x.name ?? "").trim()).filter(Boolean))].slice(0, 2);
  if (kind === "tv") {
    const n = names(r.created_by, () => true);
    return n.length ? { label: "Created by", names: n } : null;
  }
  const credits = r.credits && typeof r.credits === "object" ? (r.credits as Raw) : {};
  const n = names(credits.crew, (x) => x.job === "Director");
  return n.length ? { label: "Directed by", names: n } : null;
}

/** A film's runtime, or a series' first listed episode length, in minutes; null when unknown. */
export function runtimeOf(kind: "movie" | "tv", r: Raw): number | null {
  const v = kind === "movie" ? r.runtime : Array.isArray(r.episode_run_time) ? r.episode_run_time[0] : null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/** Who's in it: the first `limit` of the cast in billing order, each with their part and picture. */
export function castOf(kind: "movie" | "tv", r: Raw, limit = 12): { id: number; name: string; role: string | null; photo: string | null }[] {
  const block = (kind === "movie" ? r.credits : r.aggregate_credits) as Raw | undefined;
  const rows = Array.isArray(block?.cast) ? (block.cast as Raw[]) : [];
  return rows
    .map((x) => {
      const first = Array.isArray(x.roles) ? (x.roles[0] as Raw | undefined)?.character : x.character;
      const role = String(first ?? "").split(" / ")[0].replace(/\s*\((?:uncredited|voice)\)/gi, "").trim();
      return {
        id: Number(x.id), name: String(x.name ?? "").trim(), role: role || null,
        photo: typeof x.profile_path === "string" && /^\/[A-Za-z0-9_.-]+$/.test(x.profile_path) ? x.profile_path : null,
      };
    })
    .filter((x) => x.name)
    .slice(0, limit);
}
