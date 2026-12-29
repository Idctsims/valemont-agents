// The four moods on the Screening Room's front page. Each is a plain TMDB
// search (no AI): genres, or keywords by their exact names.

export const MOODS = [
  { key: "romcom", label: "Rom-com", genres: "35,10749" },
  { key: "crime", label: "Crime", genres: "80,18" },
  { key: "money", label: "Big money", keywords: ["wall street", "stock market", "billionaire", "corporate greed", "con artist"] },
  { key: "holiday", label: "Holiday", keywords: ["christmas"] },
] as const;
export type MoodKey = (typeof MOODS)[number]["key"];

export type MoodCard = { tmdbId: number; kind: "movie" | "tv"; name: string; posterPath: string | null; service: string | null };

/** Ready-made searches on the search page: each runs as if typed. */
export const IDEAS = ["A good heist", "Cozy holiday", "Wall Street money", "Mob families"] as const;
