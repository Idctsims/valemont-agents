import "server-only";

import { createClient } from "@/lib/supabase/server";

import type { PieceImage } from "./rack";
import type { Shelf, ThingKind } from "./things-kinds";

// Spaces & Gear's reads (db/101), through the owner's session (RLS). Images are
// signed for 10 minutes; a screenshot thing's image carries its crop box and the
// screenshot's size, so the page shows just the thing.

export type ThingCard = {
  id: number;
  source: "screenshot" | "link";
  kind: ThingKind;
  shelf: Shelf;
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
  images: PieceImage[];
  price: number | null;
  currency: string | null;
};

type Row = Omit<ThingCard, "image" | "images" | "price" | "currency"> & { extraction_item_id: number | null };

const COLS = "id, source, kind, shelf, category, title, brand, color, status, domain, url, notes, created_at, extraction_item_id";

async function decorate(rows: Row[], allImages: boolean): Promise<ThingCard[]> {
  if (rows.length === 0) return [];
  const supabase = await createClient();
  const ids = rows.map((r) => r.id);
  const [{ data: imgs, error: e1 }, { data: snaps, error: e2 }] = await Promise.all([
    supabase.from("thing_images").select("thing_id, sort, storage_path, x0, y0, x1, y1").in("thing_id", ids).order("sort"),
    supabase.from("thing_snapshots").select("thing_id, id, price, currency").in("thing_id", ids).order("id", { ascending: false }),
  ]);
  if (e1 || e2) throw new Error(`things: ${(e1 ?? e2)!.message}`);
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
    const { data, error } = await supabase.storage.from("fitlab").createSignedUrls(paths, 10 * 60);
    if (error) console.error("things: couldn't sign", paths.length, "images:", error.message);
    for (const s of data ?? []) if (s.path && s.signedUrl) signed.set(s.path, s.signedUrl);
  }
  return rows.map(({ extraction_item_id, ...r }) => {
    const d = extraction_item_id !== null ? dims.get(extraction_item_id) ?? null : null;
    const images: PieceImage[] = wanted.filter((i) => i.thing_id === r.id && signed.has(i.storage_path)).map((i) => ({
      url: signed.get(i.storage_path)!, crop: i.x0 === null ? null : [i.x0, i.y0, i.x1, i.y1], width: d?.width ?? null, height: d?.height ?? null,
    }));
    const snap = (snaps ?? []).find((s) => s.thing_id === r.id && s.price !== null);
    return { ...r, image: images[0] ?? null, images, price: snap ? Number(snap.price) : null, currency: snap?.currency ?? null };
  });
}

export async function thingCards(tests: boolean): Promise<ThingCard[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("things").select(COLS).eq("is_test", tests)
    .order("created_at", { ascending: false }).limit(300);
  if (error) throw new Error(`things: ${error.message}`);
  return decorate((data ?? []) as Row[], false);
}

export async function thingDetail(id: number, tests: boolean): Promise<ThingCard | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("things").select(`${COLS}, is_test`).eq("id", id).maybeSingle();
  if (error) throw new Error(`thing ${id}: ${error.message}`);
  if (!data || data.is_test !== tests) return null;
  const { is_test: _t, ...row } = data;
  void _t;
  return (await decorate([row as Row], true))[0] ?? null;
}
