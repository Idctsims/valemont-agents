"use server";

import { randomUUID } from "node:crypto";

import { refresh } from "next/cache";

import { Refusal, settle, type ActionResult } from "@/lib/action-result";
import { requireOwner } from "@/lib/auth";
import { reuseRefusal } from "@/lib/fitlab/build";
import { detailsPatch, fromUpload } from "@/lib/fitlab/piece-edit";
import { SIGNED_URL_SECONDS, jpegSize } from "@/lib/fitlab/inbox";
import { isPinterest, type ProductRead, type SizeRow } from "@/lib/fitlab/ingest";
import { downloadImages, pinImage, readProduct } from "@/lib/fitlab/link";
import { fitlabMarker } from "@/lib/fitlab/marker";
import { SLOTS, guessFromTitle, hintFor, type Slot } from "@/lib/fitlab/match";
import { normalizeSize } from "@/lib/fitlab/sizes";
import { uploadPath } from "@/lib/fitlab/upload";
import { createClient } from "@/lib/supabase/server";

// The Rack's actions (Fit Lab 6.2, db/098), all under the owner's session:
//   readLink   a product link is read (nothing saved yet: the owner confirms the
//              slot); a Pinterest link becomes an Inspo item at once (owner, Q3).
//   saveLink   the read piece: images copied into the private bucket under
//              pieces/ (the dashboard policy "fitlab owner pieces"), then
//              piece_save() writes the piece, its images and its first snapshot.
//   saveItem   a screenshot's item becomes a piece (its crop; a product page's
//              title, price and sizes when the page was read).
//   editPiece  status, slot, notes.

type Kind = "clothing" | "footwear" | "accessory";
const KINDS: Kind[] = ["clothing", "footwear", "accessory"];
const STATUSES = ["want", "owned", "archived"] as const;

export type LinkPreview =
  | { kind: "product"; url: string; domain: string; read: ProductRead; guess: { slot: Slot; kind: Kind; category: string } | null }
  | { kind: "inspo"; itemId: number };

function httpUrl(raw: unknown): URL {
  if (typeof raw !== "string" || raw.length > 2048) throw new Refusal("Paste a link.");
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new Refusal("That isn't a link.");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Refusal("That isn't a web link.");
  u.hash = "";
  return u;
}

async function marker() {
  const m = await fitlabMarker();
  if (m.kind === "refused") throw new Refusal(`Test marker refused: ${m.reason}.`);
  return m;
}

export async function readLink(input: { url: string }): Promise<ActionResult<{ preview: LinkPreview }>> {
  return settle(async () => {
    const owner = await requireOwner();
    const u = httpUrl(input.url);
    const m = await marker();
    const supabase = await createClient();

    if (isPinterest(u.toString())) {
      // A pin becomes Inspo: its image is read for items like a screenshot (owner, Q3).
      const jpeg = await pinImage(u.toString());
      const size = jpeg ? jpegSize(jpeg) : null;
      if (!jpeg || !size || size.width > 4096 || size.height > 4096) {
        throw new Refusal("Couldn't get that pin's image. Screenshot it and add the screenshot instead.");
      }
      const path = uploadPath(m.kind === "test", randomUUID());
      const up = await supabase.storage.from("fitlab").upload(path, jpeg, { contentType: "image/jpeg", upsert: false });
      if (up.error) throw new Refusal(`Couldn't store the pin's image: ${up.error.message}`);
      const link = await supabase.storage.from("fitlab").createSignedUrl(path, SIGNED_URL_SECONDS);
      if (link.error || !link.data?.signedUrl) throw new Refusal("Couldn't sign the pin's image. Try again.");
      const { data, error } = await supabase.rpc("inbox_upload", {
        p_storage_path: path, p_width: size.width, p_height: size.height, p_image_url: link.data.signedUrl,
        p_marker: m.kind === "test" ? m.marker : null,
      });
      if (error) throw new Refusal(`Couldn't add the pin: ${error.message}`);
      refresh();
      return { preview: { kind: "inspo", itemId: data as number } };
    }

    const read = await readProduct(u.toString(), supabase, owner.id);
    return { preview: { kind: "product", url: u.toString(), domain: u.hostname.toLowerCase(), read, guess: guessFromTitle(read.title) } };
  });
}

function sizesOf(rows: SizeRow[] | undefined, slot: string) {
  return (rows ?? []).slice(0, 100).map((s) => ({
    label: String(s.label).slice(0, 30),
    available: typeof s.available === "boolean" ? s.available : null,
    canon: normalizeSize(s.label, hintFor(slot)),
  }));
}

function checkChoice(slot: unknown, kind: unknown, status: unknown) {
  if (!SLOTS.includes(slot as Slot)) throw new Refusal("Pick a slot.");
  if (!KINDS.includes(kind as Kind)) throw new Refusal("Pick what kind of thing it is.");
  if (!STATUSES.includes(status as (typeof STATUSES)[number])) throw new Refusal("Want or owned?");
}

export async function saveLink(input: {
  url: string; read: ProductRead; slot: Slot; kind: Kind; category: string; status: "want" | "owned";
  /** 6.5: from a Build row, a link already on the Rack is that piece, not a refusal. */
  reuse?: boolean;
}): Promise<ActionResult<{ id: number; reused?: boolean }>> {
  return settle(async () => {
    await requireOwner();
    const u = httpUrl(input.url);
    checkChoice(input.slot, input.kind, input.status);
    const category = (input.category ?? "").trim().slice(0, 80) || "piece";
    const read = input.read;
    const m = await marker();
    const supabase = await createClient();

    // Copy the images into the private bucket: a retailer's link can break, a copy can't.
    const dir = `pieces/${m.kind === "test" ? "test/" : ""}${randomUUID()}/`;
    const images = [];
    for (const [i, img] of (await downloadImages(read.step === "blocked" ? [] : read.images ?? [])).entries()) {
      const path = `${dir}${i}.${img.ext}`;
      const up = await supabase.storage.from("fitlab").upload(path, img.bytes, { contentType: img.type, upsert: false });
      if (!up.error) images.push({ storage_path: path, source_url: img.source });
    }
    const { data, error } = await supabase.rpc("piece_save", {
      p_piece: {
        source: "link", kind: input.kind, slot: input.slot, category, status: input.status,
        title: read.title, brand: read.brand, color: read.color, url: u.toString(), domain: u.hostname.toLowerCase(),
      },
      p_images: images,
      p_snapshot: {
        step: read.step, http_status: read.httpStatus, price: read.price, currency: read.currency,
        sizes: sizesOf(read.sizes, input.slot), note: read.note,
      },
      p_marker: m.kind === "test" ? m.marker : null,
    });
    if (error) {
      if (/pieces_link_once|duplicate key/.test(error.message)) {
        if (input.reuse) {
          const { data: had } = await supabase.from("pieces").select("id, status, slot").eq("url", u.toString()).eq("is_test", m.kind === "test")
            .eq("source", "link").maybeSingle();
          if (had) {
            const why = reuseRefusal(had as { status: string; slot: string }, input.slot);
            if (why) throw new Refusal(why);
            return { id: had.id as number, reused: true };
          }
        }
        throw new Refusal("That link is already on your Rack.");
      }
      throw new Refusal(`Couldn't save it: ${error.message}`);
    }
    refresh();
    return { id: data as number };
  });
}

export async function saveItem(input: {
  itemId: number; slot: Slot; category: string; status: "want" | "owned";
  title?: string | null; brand?: string | null; color?: string | null;
  price?: number | null; currency?: string | null; sizes?: SizeRow[]; useProductPhoto?: boolean;
}): Promise<ActionResult<{ id: number }>> {
  return settle(async () => {
    await requireOwner();
    const itemId = Number(input.itemId);
    if (!Number.isSafeInteger(itemId) || itemId < 1) throw new Refusal("Unknown item.");
    const supabase = await createClient();
    const { data: item, error } = await supabase
      .from("extraction_items")
      .select("id, kind, category, slot, x0, y0, x1, y1, extraction_id, extractions(storage_path, result)")
      .eq("id", itemId)
      .maybeSingle();
    if (error || !item) throw new Refusal("That item is gone.");
    const ext = (Array.isArray(item.extractions) ? item.extractions[0] : item.extractions) as
      { storage_path: string | null; result: { page?: { photo_box?: number[] | null } | null } } | null;
    if (!ext?.storage_path) throw new Refusal("That item's screenshot isn't stored, so it can't go on the Rack.");
    if (!["clothing", "footwear", "accessory"].includes(item.kind)) throw new Refusal("The Rack is for things you wear.");
    checkChoice(input.slot, item.kind, input.status);
    const photo = input.useProductPhoto ? ext.result?.page?.photo_box : null;
    const crop = Array.isArray(photo) && photo.length === 4 ? photo : [item.x0, item.y0, item.x1, item.y1];
    const m = await marker();
    const { data, error: e2 } = await supabase.rpc("piece_save", {
      p_piece: {
        source: "screenshot", kind: item.kind, slot: input.slot, status: input.status,
        category: (input.category ?? item.category).trim().slice(0, 80) || item.category,
        title: input.title ?? null, brand: input.brand ?? null, color: input.color ?? null, extraction_item_id: itemId,
      },
      p_images: [{ storage_path: ext.storage_path, crop }],
      p_snapshot: {
        step: "screenshot", price: input.price ?? null, currency: input.currency ?? null,
        sizes: sizesOf(input.sizes, input.slot),
      },
      p_marker: m.kind === "test" ? m.marker : null,
    });
    if (e2) throw new Refusal(`Couldn't save it: ${e2.message}`);
    refresh();
    return { id: data as number };
  });
}

export async function editPiece(input: {
  id: number; status?: string; slot?: string; notes?: string;
  /** The Edit button (owner, Dec 1): the piece's details. */
  title?: string | null; brand?: string | null; color?: string | null; category?: string | null;
}): Promise<ActionResult> {
  return settle(async () => {
    await requireOwner();
    const id = Number(input.id);
    if (!Number.isSafeInteger(id) || id < 1) throw new Refusal("Unknown piece.");
    const patch: Record<string, string | null> = {};
    if (input.status !== undefined) {
      if (!STATUSES.includes(input.status as (typeof STATUSES)[number])) throw new Refusal("Want, owned or archived?");
      patch.status = input.status;
    }
    if (input.slot !== undefined) {
      if (!SLOTS.includes(input.slot as Slot)) throw new Refusal("Pick a slot.");
      patch.slot = input.slot;
    }
    if (input.notes !== undefined) patch.notes = input.notes.trim().slice(0, 1000) || null;
    try {
      Object.assign(patch, detailsPatch({ title: input.title, brand: input.brand, color: input.color, category: input.category }));
    } catch (e) {
      throw new Refusal((e as Error).message);
    }
    if (Object.keys(patch).length === 0) return;
    const supabase = await createClient();
    const { error } = await supabase.from("pieces").update(patch).eq("id", id);
    if (error) throw new Refusal(`Couldn't save that: ${error.message}`);
    refresh();
  });
}

/**
 * From a screenshot added to this piece (db/101 piece_add_from_upload): its
 * product page's price and sizes as a new reading, and/or the screenshot as a
 * photo (cropped to the product photo when the page showed one).
 */
export async function pieceFromUpload(input: { pieceId: number; itemId: number; details: boolean; photo: boolean }): Promise<ActionResult> {
  return settle(async () => {
    await requireOwner();
    await marker();
    const pieceId = Number(input.pieceId);
    const itemId = Number(input.itemId);
    if (![pieceId, itemId].every((v) => Number.isSafeInteger(v) && v > 0)) throw new Refusal("Unknown screenshot.");
    if (!input.details && !input.photo) throw new Refusal("Nothing to add.");
    const supabase = await createClient();
    const [{ data: piece }, { data: ext }] = await Promise.all([
      supabase.from("pieces").select("slot").eq("id", pieceId).maybeSingle(),
      supabase.from("extractions").select("result").eq("inbox_item_id", itemId).maybeSingle(),
    ]);
    if (!piece) throw new Refusal("That piece is gone.");
    if (!ext) throw new Refusal("That screenshot isn't read yet. Give it a minute.");
    const page = ((ext.result as { page?: { price: number | null; currency: string | null; sizes: SizeRow[]; photo_box: number[] | null } | null } | null)?.page) ?? null;
    const can = fromUpload(page);
    if (input.details && !can.details) throw new Refusal("No price or sizes were read from that screenshot.");
    const priced = page && page.price !== null && page.price > 0 && page.currency;
    const { error } = await supabase.rpc("piece_add_from_upload", {
      p_piece: pieceId, p_item: itemId,
      p_snapshot: input.details && page
        ? { price: priced ? page.price : null, currency: priced ? page.currency : null, sizes: sizesOf(page.sizes, piece.slot) }
        : null,
      p_photo: !!input.photo,
      p_crop: input.photo ? can.crop : null,
    });
    if (error) throw new Refusal(/at most 10 images/.test(error.message) ? "This piece already has 10 pictures." : `Couldn't add that: ${error.message}`);
    refresh();
  });
}
