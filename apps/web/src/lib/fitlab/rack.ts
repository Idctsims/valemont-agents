import "server-only";

import { createClient } from "@/lib/supabase/server";

import { pieceFit, type Fit } from "./match";
import type { SizeProfile } from "./profile";

// The Rack's reads (Fit Lab 6.2, db/098), through the owner's session (RLS).
// Images are signed for 10 minutes from the private bucket; a screenshot
// piece's image carries its crop box and the screenshot's size, so the page
// can show just the product.

export type PieceImage = { url: string; crop: [number, number, number, number] | null; width: number | null; height: number | null };

export type PieceCard = {
  id: number;
  source: "screenshot" | "link";
  kind: string;
  slot: string;
  category: string;
  title: string | null;
  brand: string | null;
  color: string | null;
  status: "want" | "owned" | "archived";
  domain: string | null;
  url: string | null;
  notes: string | null;
  created_at: string;
  image: PieceImage | null;
  price: number | null;
  currency: string | null;
  step: string | null;
  sizes: { label: string; available: boolean | null }[];
  fit: Fit;
  fitSize: string | null;
};

type Row = {
  id: number; source: "screenshot" | "link"; kind: string; slot: string; category: string; title: string | null;
  brand: string | null; color: string | null; status: "want" | "owned" | "archived"; domain: string | null;
  url: string | null; notes: string | null; created_at: string; extraction_item_id: number | null;
};

const PIECE_COLS = "id, source, kind, slot, category, title, brand, color, status, domain, url, notes, created_at, extraction_item_id";

async function latestProfile(tests: boolean): Promise<SizeProfile | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("size_profiles").select("profile").eq("is_test", tests)
    .order("version", { ascending: false }).limit(1).maybeSingle();
  return (data?.profile as SizeProfile | undefined) ?? null;
}

async function decorate(rows: Row[], tests: boolean, allImages = false): Promise<(PieceCard & { images: PieceImage[] })[]> {
  if (rows.length === 0) return [];
  const supabase = await createClient();
  const ids = rows.map((r) => r.id);
  const [{ data: imgs, error: e1 }, { data: snaps, error: e2 }, profile] = await Promise.all([
    supabase.from("piece_images").select("piece_id, sort, storage_path, x0, y0, x1, y1").in("piece_id", ids).order("sort"),
    supabase.from("piece_snapshots").select("piece_id, id, step, price, currency, sizes").in("piece_id", ids).order("id", { ascending: false }),
    latestProfile(tests),
  ]);
  if (e1 || e2) throw new Error(`rack: ${(e1 ?? e2)!.message}`);
  // A screenshot piece's size comes from its extraction.
  const itemIds = rows.map((r) => r.extraction_item_id).filter((x): x is number => x !== null);
  const dims = new Map<number, { width: number; height: number }>();
  if (itemIds.length) {
    const { data } = await supabase.from("extraction_items").select("id, extractions(width, height)").in("id", itemIds);
    for (const d of data ?? []) {
      const e = (Array.isArray(d.extractions) ? d.extractions[0] : d.extractions) as { width: number; height: number } | null;
      if (e) dims.set(d.id, e);
    }
  }
  const wanted = (imgs ?? []).filter((i) => allImages || i.sort === 0);
  const paths = [...new Set(wanted.map((i) => i.storage_path))];
  const signed = new Map<string, string>();
  if (paths.length) {
    const { data } = await supabase.storage.from("fitlab").createSignedUrls(paths, 10 * 60);
    for (const s of data ?? []) if (s.path && s.signedUrl) signed.set(s.path, s.signedUrl);
  }
  return rows.map((r) => {
    const d = r.extraction_item_id !== null ? dims.get(r.extraction_item_id) ?? null : null;
    const images: PieceImage[] = wanted
      .filter((i) => i.piece_id === r.id && signed.has(i.storage_path))
      .map((i) => ({
        url: signed.get(i.storage_path)!,
        crop: i.x0 === null ? null : [i.x0, i.y0, i.x1, i.y1],
        width: d?.width ?? null,
        height: d?.height ?? null,
      }));
    const snap = (snaps ?? []).find((s) => s.piece_id === r.id);
    const sizes = ((snap?.sizes ?? []) as { label: string; available: boolean | null }[]).map((s) => ({ label: s.label, available: s.available }));
    const { fit, size } = pieceFit(sizes, profile, r.slot, r.brand);
    return {
      ...r, image: images[0] ?? null, images, price: snap?.price === null || snap?.price === undefined ? null : Number(snap.price),
      currency: snap?.currency ?? null, step: snap?.step ?? null, sizes, fit, fitSize: size,
    };
  });
}

export async function rackPieces(tests: boolean): Promise<PieceCard[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("pieces").select(PIECE_COLS).eq("is_test", tests)
    .order("created_at", { ascending: false }).limit(300);
  if (error) throw new Error(`rack: ${error.message}`);
  return decorate((data ?? []) as Row[], tests);
}

/** Named pieces, real or test as the request is (the Fits board and gallery). */
export async function piecesByIds(ids: number[], tests: boolean): Promise<PieceCard[]> {
  if (ids.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.from("pieces").select(PIECE_COLS).eq("is_test", tests).in("id", ids);
  if (error) throw new Error(`pieces: ${error.message}`);
  return decorate((data ?? []) as Row[], tests);
}

export async function pieceDetail(id: number, tests: boolean): Promise<(PieceCard & { images: PieceImage[] }) | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("pieces").select(`${PIECE_COLS}, is_test`).eq("id", id).maybeSingle();
  if (error) throw new Error(`piece ${id}: ${error.message}`);
  if (!data || data.is_test !== tests) return null;
  return (await decorate([data as Row], tests, true))[0] ?? null;
}
