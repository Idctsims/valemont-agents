import "server-only";

import { createClient } from "@/lib/supabase/server";

import type { ProfileVersion, SizeProfile } from "./profile";

// Fit Lab's reads (db/096), all through the owner's session (RLS:
// is_owner()). A page reads only its own rows. Test rows show only to a
// request carrying the verified e2e marker (`tests`).

export type InboxStatus = "queued" | "stuck" | "waiting_ingest" | "detected" | "failed";

/** An image still `queued` after this long is shown as stuck: its job died before it ran
 *  (e.g. "no handler", Dec 1), so it will never write an event of its own. */
export const STUCK_AFTER_MS = 15 * 60 * 1000;

export type TokenRow = { id: number; label: string; created_at: string; revoked_at: string | null; last_used_at: string | null };

export type SendRow = {
  id: number;
  kind: "image" | "url" | "page";
  /** Where it came from (db/097): the app's upload or the optional Shortcut. */
  source: "app" | "shortcut";
  url: string | null;
  received_at: string;
  status: InboxStatus;
  reason: string | null;
  extraction_id: number | null;
};

export type ExtractionSummary = {
  id: number; created_at: string; item_count: number; categories: string[]; source: string;
  /** The redesign's thumbnail: a 10-minute signed link, or null (a local or unstored image). */
  imageUrl: string | null;
};

export type ExtractionItem = {
  id: number;
  idx: number;
  kind: string;
  category: string;
  slot: string | null;
  slot_flagged: boolean;
  attributes: Record<string, string>;
  brand_guess: string | null;
  confidence: Record<string, number>;
  box: [number, number, number, number];
  edited: boolean;
};

/** What a product-page screenshot showed (6.2; core/vision.py product_page), or null. */
export type ProductPage = {
  title: string | null;
  brand: string | null;
  price: number | null;
  currency: string | null;
  color: string | null;
  sizes: { label: string; available: boolean | null }[];
  photo_box: number[] | null;
  item_index: number | null;
};

export type ExtractionDetail = {
  id: number;
  page: ProductPage | null;
  created_at: string;
  width: number;
  height: number;
  model: string;
  label: string | null;
  imageUrl: string | null;
  /** The screenshot is stored (a local test extraction has none): things can be kept from it. */
  stored: boolean;
  items: ExtractionItem[];
};

export async function profileVersions(tests: boolean, limit = 12): Promise<ProfileVersion[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("size_profiles")
    .select("id, version, created_at, profile")
    .eq("is_test", tests)
    .order("version", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`size profiles: ${error.message}`);
  return (data ?? []).map((r) => ({ ...r, profile: r.profile as SizeProfile }));
}

export async function inboxTokens(): Promise<TokenRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inbox_tokens")
    .select("id, label, created_at, revoked_at, last_used_at")
    .eq("is_test", false)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) throw new Error(`inbox tokens: ${error.message}`);
  return data ?? [];
}

/** Inbox items that are a Rack piece's own screenshots (db/101 piece_uploads):
 *  product photos, kept off Inspo (owner, Dec 2). */
export async function pieceUploadItemIds(tests: boolean): Promise<Set<number>> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("piece_uploads").select("inbox_item_id").eq("is_test", tests);
  if (error) throw new Error(`piece uploads: ${error.message}`);
  return new Set((data ?? []).map((r) => r.inbox_item_id as number));
}

/** The latest sends with each one's latest status, leaving out the items in `hide`. */
export async function recentSends(tests: boolean, limit = 20, hide: Set<number> = new Set()): Promise<SendRow[]> {
  const supabase = await createClient();
  const { data: rows, error } = await supabase
    .from("inbox_items")
    .select("id, kind, source, url, received_at")
    .eq("is_test", tests)
    .order("received_at", { ascending: false })
    .limit(limit + hide.size);
  if (error) throw new Error(`inbox items: ${error.message}`);
  const items = (rows ?? []).filter((i) => !hide.has(i.id)).slice(0, limit);
  if (!items.length) return [];
  const { data: events, error: e2 } = await supabase
    .from("inbox_item_events")
    .select("item_id, status, reason, extraction_id, id")
    .in("item_id", items.map((i) => i.id))
    .order("id", { ascending: false });
  if (e2) throw new Error(`inbox events: ${e2.message}`);
  const latest = new Map<number, { status: InboxStatus; reason: string | null; extraction_id: number | null }>();
  for (const e of events ?? []) if (!latest.has(e.item_id)) latest.set(e.item_id, e);
  const now = Date.now();
  return items.map((i) => {
    const e = latest.get(i.id);
    let status: InboxStatus = e?.status ?? "queued";
    let reason = e?.reason ?? null;
    if (status === "queued" && now - Date.parse(i.received_at) > STUCK_AFTER_MS) {
      status = "stuck";
      reason = "Not read after 15 minutes. Send the image again.";
    }
    return { ...i, status, reason, extraction_id: e?.extraction_id ?? null };
  });
}

/** The latest read images, leaving out those read from the inbox items in `hide`. */
export async function recentExtractions(tests: boolean, limit = 30, hide: Set<number> = new Set()): Promise<ExtractionSummary[]> {
  const supabase = await createClient();
  const { data: rows, error } = await supabase
    .from("extractions")
    .select("id, created_at, item_count, source, storage_path, inbox_item_id, extraction_items(category)")
    .eq("is_test", tests)
    .eq("schema", "scene_items")
    .order("created_at", { ascending: false })
    .limit(limit + hide.size);
  if (error) throw new Error(`extractions: ${error.message}`);
  const data = (rows ?? []).filter((r) => r.inbox_item_id == null || !hide.has(r.inbox_item_id)).slice(0, limit);
  const paths = [...new Set((data ?? []).map((r) => r.storage_path).filter((x): x is string => !!x))];
  const signed = new Map<string, string>();
  if (paths.length) {
    const { data: urls, error: e2 } = await supabase.storage.from("fitlab").createSignedUrls(paths, 10 * 60);
    if (e2) console.error("inspo thumbnails: couldn't sign", paths.length, "images:", e2.message);
    for (const u of urls ?? []) if (u.path && u.signedUrl) signed.set(u.path, u.signedUrl);
  }
  return (data ?? []).map((r) => ({
    id: r.id,
    created_at: r.created_at,
    item_count: r.item_count,
    source: r.source,
    categories: [...new Set((r.extraction_items ?? []).map((i: { category: string }) => i.category))],
    imageUrl: r.storage_path ? signed.get(r.storage_path) ?? null : null,
  }));
}

export async function extractionDetail(id: number, tests: boolean): Promise<ExtractionDetail | null> {
  const supabase = await createClient();
  const { data: e, error } = await supabase
    .from("extractions")
    .select("id, created_at, width, height, model, label, storage_path, is_test, result")
    .eq("id", id)
    .eq("schema", "scene_items")
    .maybeSingle();
  if (error) throw new Error(`extraction ${id}: ${error.message}`);
  if (!e || e.is_test !== tests) return null;
  const { data: items, error: e2 } = await supabase
    .from("extraction_items")
    .select("id, idx, kind, category, slot, slot_flagged, attributes, brand_guess, confidence, x0, y0, x1, y1")
    .eq("extraction_id", id)
    .order("idx");
  if (e2) throw new Error(`extraction ${id} items: ${e2.message}`);
  const ids = (items ?? []).map((i) => i.id);
  const edits = new Map<number, [number, number, number, number]>();
  if (ids.length) {
    const { data: ed, error: e3 } = await supabase
      .from("extraction_box_edits")
      .select("item_id, x0, y0, x1, y1, id")
      .in("item_id", ids)
      .order("id", { ascending: false });
    if (e3) throw new Error(`extraction ${id} edits: ${e3.message}`);
    for (const x of ed ?? []) if (!edits.has(x.item_id)) edits.set(x.item_id, [x.x0, x.y0, x.x1, x.y1]);
  }
  let imageUrl: string | null = null;
  if (e.storage_path) {
    // The owner's session signs it through the bucket's one policy ("fitlab owner read").
    const { data: link } = await supabase.storage.from("fitlab").createSignedUrl(e.storage_path, 10 * 60);
    imageUrl = link?.signedUrl ?? null;
  }
  return {
    id: e.id,
    page: ((e.result as { page?: ProductPage | null } | null)?.page ?? null),
    created_at: e.created_at,
    width: e.width,
    height: e.height,
    model: e.model,
    label: e.label,
    imageUrl,
    stored: !!e.storage_path,
    items: (items ?? []).map((i) => ({
      id: i.id,
      idx: i.idx,
      kind: i.kind,
      category: i.category,
      slot: i.slot,
      slot_flagged: i.slot_flagged,
      attributes: (i.attributes ?? {}) as Record<string, string>,
      brand_guess: i.brand_guess,
      confidence: (i.confidence ?? {}) as Record<string, number>,
      box: edits.get(i.id) ?? [i.x0, i.y0, i.x1, i.y1],
      edited: edits.has(i.id),
    })),
  };
}
