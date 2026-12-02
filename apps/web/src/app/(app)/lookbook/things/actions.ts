"use server";

import { randomUUID } from "node:crypto";

import { refresh } from "next/cache";

import { Refusal, settle, type ActionResult } from "@/lib/action-result";
import { requireOwner } from "@/lib/auth";
import type { ProductRead } from "@/lib/fitlab/ingest";
import { downloadImages } from "@/lib/fitlab/link";
import { fitlabMarker } from "@/lib/fitlab/marker";
import { SHELVES, isThingKind, snapshotMoney, type Shelf, type ThingKind } from "@/lib/fitlab/things-kinds";
import { createClient } from "@/lib/supabase/server";

// Spaces & Gear (db/101; docs/fitlab_things.md): the non-clothing things kept
// from Inspo. From a screenshot's item (its crop is its picture) or from a
// shop link read like the Rack's (title, brand, price, photos copied to the
// private bucket under pieces/). Reading a link is the Rack's readLink.

const STATUSES = ["want", "owned", "archived"] as const;

async function marker() {
  const m = await fitlabMarker();
  if (m.kind === "refused") throw new Refusal(`Test marker refused: ${m.reason}.`);
  return m;
}

function checkShelf(shelf: unknown): Shelf {
  if (!SHELVES.includes(shelf as Shelf)) throw new Refusal("Spaces or Gear?");
  return shelf as Shelf;
}

function checkStatus(status: unknown): "want" | "owned" {
  if (status !== "want" && status !== "owned") throw new Refusal("Want it or own it?");
  return status;
}

/** A screenshot's non-clothing item to Spaces or Gear, its crop as its picture. */
export async function saveThingItem(input: { itemId: number; shelf: Shelf; status: "want" | "owned" }): Promise<ActionResult<{ id: number }>> {
  return settle(async () => {
    await requireOwner();
    const itemId = Number(input.itemId);
    if (!Number.isSafeInteger(itemId) || itemId < 1) throw new Refusal("Unknown item.");
    const shelf = checkShelf(input.shelf);
    const status = checkStatus(input.status);
    const supabase = await createClient();
    const { data: item, error } = await supabase.from("extraction_items")
      .select("id, kind, category, attributes, brand_guess, x0, y0, x1, y1, extractions(storage_path)").eq("id", itemId).maybeSingle();
    if (error || !item) throw new Refusal("That item is gone.");
    if (!isThingKind(item.kind)) throw new Refusal("Clothing goes on the Rack.");
    const ext = (Array.isArray(item.extractions) ? item.extractions[0] : item.extractions) as { storage_path: string | null } | null;
    if (!ext?.storage_path) throw new Refusal("That item's screenshot isn't stored, so it can't be kept.");
    const attrs = (item.attributes ?? {}) as Record<string, string>;
    const m = await marker();
    const { data, error: e2 } = await supabase.rpc("thing_save", {
      p_thing: {
        source: "screenshot", kind: item.kind, shelf, status, category: item.category,
        brand: item.brand_guess ?? null, color: attrs.color ?? null, extraction_item_id: itemId,
      },
      p_images: [{ storage_path: ext.storage_path, crop: [item.x0, item.y0, item.x1, item.y1] }],
      p_snapshot: { step: "screenshot" },
      p_marker: m.kind === "test" ? m.marker : null,
    });
    if (e2) throw new Refusal(`Couldn't save it: ${e2.message}`);
    refresh();
    return { id: data as number };
  });
}

/** A shop link to Spaces or Gear (the read comes from the Rack's readLink). */
export async function saveThingLink(input: {
  url: string; read: ProductRead; kind: ThingKind; shelf: Shelf; category: string; status: "want" | "owned";
}): Promise<ActionResult<{ id: number }>> {
  return settle(async () => {
    await requireOwner();
    let u: URL;
    try {
      u = new URL(String(input.url).trim());
    } catch {
      throw new Refusal("That isn't a link.");
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Refusal("That isn't a web link.");
    u.hash = "";
    if (!isThingKind(input.kind)) throw new Refusal("What kind of thing is it?");
    const shelf = checkShelf(input.shelf);
    const status = checkStatus(input.status);
    const category = (input.category ?? "").trim().slice(0, 80) || input.kind;
    const read = input.read;
    const m = await marker();
    const supabase = await createClient();
    const dir = `pieces/${m.kind === "test" ? "test/" : ""}${randomUUID()}/`;
    const images = [];
    for (const [i, img] of (await downloadImages(read.step === "blocked" ? [] : read.images ?? [])).entries()) {
      const path = `${dir}${i}.${img.ext}`;
      const up = await supabase.storage.from("fitlab").upload(path, img.bytes, { contentType: img.type, upsert: false });
      if (!up.error) images.push({ storage_path: path, source_url: img.source });
    }
    const { data, error } = await supabase.rpc("thing_save", {
      p_thing: {
        source: "link", kind: input.kind, shelf, category, status,
        title: read.title, brand: read.brand, color: read.color, url: u.toString(), domain: u.hostname.toLowerCase(),
      },
      p_images: images,
      p_snapshot: (() => {
        const money = snapshotMoney(read.price, read.currency);
        return { step: read.step, http_status: read.httpStatus, price: money.price, currency: money.currency,
                 note: [read.note, money.note].filter(Boolean).join(" ").slice(0, 300) || null };
      })(),
      p_marker: m.kind === "test" ? m.marker : null,
    });
    if (error) {
      if (/things_link_once|duplicate key/.test(error.message)) throw new Refusal("That link is already in Spaces & Gear.");
      throw new Refusal(`Couldn't save it: ${error.message}`);
    }
    refresh();
    return { id: data as number };
  });
}

export async function editThing(input: { id: number; status?: string; shelf?: string; notes?: string }): Promise<ActionResult> {
  return settle(async () => {
    await requireOwner();
    await marker();
    const id = Number(input.id);
    if (!Number.isSafeInteger(id) || id < 1) throw new Refusal("Unknown thing.");
    const patch: Record<string, string | null> = {};
    if (input.status !== undefined) {
      if (!STATUSES.includes(input.status as (typeof STATUSES)[number])) throw new Refusal("Want, owned or archived?");
      patch.status = input.status;
    }
    if (input.shelf !== undefined) patch.shelf = checkShelf(input.shelf);
    if (input.notes !== undefined) patch.notes = input.notes.trim().slice(0, 1000) || null;
    if (Object.keys(patch).length === 0) return;
    const supabase = await createClient();
    const { error } = await supabase.from("things").update(patch).eq("id", id);
    if (error) throw new Refusal(`Couldn't save that: ${error.message}`);
    refresh();
  });
}
