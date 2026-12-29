import "server-only";

import { createClient } from "@/lib/supabase/server";

import type { Background, InspoImage, Placed } from "./board";
import { piecesByIds, rackPieces, type PieceImage } from "./rack";

// Fits' reads (Fit Lab 6.3, db/099), through the owner's session (RLS). A
// fit's look is its latest version unless a version is asked for; every
// version keeps the slot each piece filled when it was saved (§0.14a).

export type BoardPiece = {
  id: number;
  title: string | null;
  category: string;
  slot: string;
  status: string;
  /** 6.5: the colour check and the build read these. */
  color: string | null;
  brand: string | null;
  price: number | null;
  currency: string | null;
  image: PieceImage | null;
  cutoutUrl: string | null;
};

export type LayoutItem = Placed & { slot: string };

export type FitVersion = {
  version: number;
  created_at: string;
  layout: LayoutItem[];
  background: Background;
  total: number | null;
  currency: string | null;
};

export type FitSummary = {
  id: number;
  name: string;
  occasion: string[];
  season: string[];
  archived: boolean;
  updated_at: string;
  /** db/107: the Inspo image this fit is compared against, or null. */
  inspo_extraction_id: number | null;
  latest: FitVersion;
};

/** An Inspo image a fit may be compared against (db/107's rule: a stored Inspo image, this side), signed. */
export async function inspoImage(extractionId: number, tests: boolean): Promise<InspoImage | null> {
  const supabase = await createClient();
  const { data: e, error } = await supabase.from("extractions").select("id, storage_path, width, height, is_test, schema")
    .eq("id", extractionId).maybeSingle();
  if (error) throw new Error(`inspo ${extractionId}: ${error.message}`);
  if (!e || e.is_test !== tests || e.schema !== "scene_items" || !e.storage_path) return null;
  const { data: link } = await supabase.storage.from("fitlab").createSignedUrl(e.storage_path, 10 * 60);
  return { id: e.id, url: link?.signedUrl ?? null, width: e.width, height: e.height };
}

/** Each piece's newest stored cutout, signed for 10 minutes. */
export async function cutoutUrls(ids: number[], tests: boolean): Promise<Map<number, string>> {
  if (ids.length === 0) return new Map();
  const supabase = await createClient();
  const { data, error } = await supabase.from("piece_cutouts").select("piece_id, storage_path")
    .in("piece_id", ids).eq("is_test", tests).order("id", { ascending: false });
  if (error) throw new Error(`cutouts: ${error.message}`);
  const latest = new Map<number, string>();
  for (const c of data ?? []) if (!latest.has(c.piece_id)) latest.set(c.piece_id, c.storage_path);
  const signed = new Map<string, string>();
  if (latest.size) {
    const { data: urls } = await supabase.storage.from("fitlab").createSignedUrls([...latest.values()], 10 * 60);
    for (const s of urls ?? []) if (s.path && s.signedUrl) signed.set(s.path, s.signedUrl);
  }
  return new Map([...latest].flatMap(([id, path]) => (signed.has(path) ? [[id, signed.get(path)!] as const] : [])));
}

async function withCutouts(cards: Awaited<ReturnType<typeof rackPieces>>, tests: boolean): Promise<BoardPiece[]> {
  const urls = await cutoutUrls(cards.map((c) => c.id), tests);
  return cards.map((c) => ({
    id: c.id, title: c.title, category: c.category, slot: c.slot, status: c.status, color: c.color, brand: c.brand,
    price: c.price, currency: c.currency,
    image: c.image, cutoutUrl: urls.get(c.id) ?? null,
  }));
}

/** Every piece the board can use: the Rack, archived pieces left out. */
export async function boardPalette(tests: boolean): Promise<BoardPiece[]> {
  return withCutouts((await rackPieces(tests)).filter((p) => p.status !== "archived"), tests);
}

/** Pieces a layout names (archived ones too: a saved fit keeps showing them). */
export async function layoutPieces(ids: number[], tests: boolean): Promise<BoardPiece[]> {
  return withCutouts(await piecesByIds([...new Set(ids)], tests), tests);
}

type VersionRow = { fit_id: number; version: number; created_at: string; layout: LayoutItem[]; background: Background; total: string | number | null; currency: string | null };

const version = (r: VersionRow): FitVersion => ({
  version: r.version, created_at: r.created_at, layout: r.layout, background: r.background,
  total: r.total === null ? null : Number(r.total), currency: r.currency,
});

export async function fitList(tests: boolean): Promise<{ fits: FitSummary[]; pieces: BoardPiece[] }> {
  const supabase = await createClient();
  const { data: fits, error } = await supabase.from("fits").select("id, name, occasion, season, archived, updated_at, inspo_extraction_id")
    .eq("is_test", tests).order("updated_at", { ascending: false }).limit(200);
  if (error) throw new Error(`fits: ${error.message}`);
  if (!fits?.length) return { fits: [], pieces: [] };
  const { data: versions, error: e2 } = await supabase.from("fit_versions")
    .select("fit_id, version, created_at, layout, background, total, currency")
    .in("fit_id", fits.map((f) => f.id)).order("version", { ascending: false });
  if (e2) throw new Error(`fit versions: ${e2.message}`);
  const latest = new Map<number, VersionRow>();
  for (const v of (versions ?? []) as VersionRow[]) if (!latest.has(v.fit_id)) latest.set(v.fit_id, v);
  const out = fits.filter((f) => latest.has(f.id)).map((f) => ({ ...f, latest: version(latest.get(f.id)!) }));
  const pieces = await layoutPieces(out.flatMap((f) => f.latest.layout.map((l) => l.piece_id)), tests);
  return { fits: out, pieces };
}

export async function fitDetail(id: number, tests: boolean, want?: number): Promise<{
  fit: Omit<FitSummary, "latest">; shown: FitVersion; versions: FitVersion[]; pieces: BoardPiece[]; inspo: InspoImage | null;
} | null> {
  const supabase = await createClient();
  const { data: fit, error } = await supabase.from("fits").select("id, name, occasion, season, archived, updated_at, inspo_extraction_id, is_test")
    .eq("id", id).maybeSingle();
  if (error) throw new Error(`fit ${id}: ${error.message}`);
  if (!fit || fit.is_test !== tests) return null;
  const { data: rows, error: e2 } = await supabase.from("fit_versions")
    .select("fit_id, version, created_at, layout, background, total, currency").eq("fit_id", id).order("version", { ascending: false });
  if (e2) throw new Error(`fit ${id} versions: ${e2.message}`);
  const versions = ((rows ?? []) as VersionRow[]).map(version);
  if (versions.length === 0) return null;
  const shown = versions.find((v) => v.version === want) ?? versions[0];
  const { is_test: _t, ...rest } = fit;
  void _t;
  const [pieces, inspo] = await Promise.all([
    layoutPieces(shown.layout.map((l) => l.piece_id), tests),
    fit.inspo_extraction_id === null ? Promise.resolve(null) : inspoImage(fit.inspo_extraction_id, tests),
  ]);
  return { fit: rest, shown, versions, pieces, inspo };
}
