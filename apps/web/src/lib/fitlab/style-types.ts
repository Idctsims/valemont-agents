// Fit Lab 6.5: Style DNA's shape (db/100 style_dna), shared by the server reads
// (style.ts) and the pure modules (build.ts, colour.ts).

export type StyleDna = {
  id: number;
  version: number;
  at: string;
  summary: string;
  palette: { name: string; hex: string }[];
  silhouettes: string[];
  staples: string[];
  sources: { refs: number; pieces: number; fits: number; inspo: number };
};

/** Shown once there are this many references and Rack pieces (docs/fitlab_phase65.md §6). */
export const STYLE_MIN_REFS = 3;
export const STYLE_MIN_PIECES = 3;
