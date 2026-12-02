import "server-only";

import { createClient } from "@/lib/supabase/server";

import type { InboxStatus, ProductPage } from "./data";
import { STUCK_AFTER_MS } from "./data";

// Screenshots added to a piece already on the Rack (db/101 piece_uploads):
// each with its reading status and, once read, what its product page showed.

export type PieceUpload = {
  itemId: number;
  at: string;
  status: InboxStatus;
  reason: string | null;
  imageUrl: string | null;
  page: ProductPage | null;
};

export async function pieceUploads(pieceId: number, tests: boolean): Promise<PieceUpload[]> {
  const supabase = await createClient();
  const { data: links, error } = await supabase.from("piece_uploads").select("inbox_item_id").eq("piece_id", pieceId)
    .eq("is_test", tests).order("id", { ascending: false }).limit(20);
  if (error) throw new Error(`piece uploads: ${error.message}`);
  const ids = (links ?? []).map((l) => l.inbox_item_id as number);
  if (ids.length === 0) return [];
  const [{ data: items }, { data: events }, { data: exts }] = await Promise.all([
    supabase.from("inbox_items").select("id, storage_path, received_at").in("id", ids),
    supabase.from("inbox_item_events").select("item_id, status, reason, id").in("item_id", ids).order("id", { ascending: false }),
    supabase.from("extractions").select("inbox_item_id, result").in("inbox_item_id", ids),
  ]);
  const latest = new Map<number, { status: InboxStatus; reason: string | null }>();
  for (const e of events ?? []) if (!latest.has(e.item_id)) latest.set(e.item_id, e as { status: InboxStatus; reason: string | null });
  const pages = new Map((exts ?? []).map((e) => [e.inbox_item_id as number, ((e.result as { page?: ProductPage | null } | null)?.page ?? null)]));
  const detected = new Set((exts ?? []).map((e) => e.inbox_item_id as number));
  const paths = (items ?? []).map((i) => i.storage_path).filter((p): p is string => !!p);
  const signed = new Map<string, string>();
  if (paths.length) {
    const { data, error: e2 } = await supabase.storage.from("fitlab").createSignedUrls(paths, 10 * 60);
    if (e2) console.error("piece uploads: couldn't sign", paths.length, "images:", e2.message);
    for (const s of data ?? []) if (s.path && s.signedUrl) signed.set(s.path, s.signedUrl);
  }
  const now = Date.now();
  return ids.map((id) => {
    const it = (items ?? []).find((i) => i.id === id);
    const ev = latest.get(id);
    let status: InboxStatus = detected.has(id) ? "detected" : ev?.status ?? "queued";
    let reason = ev?.reason ?? null;
    if (status === "queued" && it && now - Date.parse(it.received_at) > STUCK_AFTER_MS) {
      status = "stuck";
      reason = "Not read after 15 minutes. Add it again.";
    }
    return {
      itemId: id, at: it?.received_at ?? "", status, reason,
      imageUrl: it?.storage_path ? signed.get(it.storage_path) ?? null : null,
      page: pages.get(id) ?? null,
    };
  });
}
