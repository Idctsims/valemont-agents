"use server";

import { refresh } from "next/cache";

import { randomUUID } from "node:crypto";

import { Refusal, settle, type ActionResult } from "@/lib/action-result";
import { requireOwner } from "@/lib/auth";
import { SIGNED_URL_SECONDS } from "@/lib/fitlab/inbox";
import { fitlabMarker } from "@/lib/fitlab/marker";
import { MAX_BATCH, isUploadPath, uploadPath } from "@/lib/fitlab/upload";
import { createClient } from "@/lib/supabase/server";

// Uploading screenshots in the app (Fit Lab 6.1b, db/097). Two steps around
// the browser's own upload to the private bucket (the owner's session, the
// dashboard policy "fitlab owner upload", uploads/ only):
//   1. prepareUploads: where each file goes (a fresh name; uploads/test/ for a
//      request with the verified e2e marker).
//   2. registerUploads: sign each uploaded file for 1 hour (signing fails for
//      a file that is not there) and record it with inbox_upload(), which
//      queues its vision_detect job.

export async function prepareUploads(input: { count: number }): Promise<ActionResult<{ paths: string[] }>> {
  return settle(async () => {
    await requireOwner();
    const count = Number(input.count);
    if (!Number.isInteger(count) || count < 1 || count > MAX_BATCH) throw new Refusal(`Add 1 to ${MAX_BATCH} screenshots at a time.`);
    const marker = await fitlabMarker();
    if (marker.kind === "refused") throw new Refusal(`Test marker refused: ${marker.reason}.`);
    return { paths: Array.from({ length: count }, () => uploadPath(marker.kind === "test", randomUUID())) };
  });
}

export type Registered = { path: string; ok: boolean; id?: number; error?: string };

export async function registerUploads(input: {
  files: { path: string; width: number; height: number }[];
  /** 6.5: mark each as a style reference (db/100 style_ref_marks). */
  asReference?: boolean;
  /** A screenshot for a piece already on the Rack (db/101 piece_attach_upload). */
  attachPieceId?: number;
}): Promise<ActionResult<{ results: Registered[] }>> {
  return settle(async () => {
    await requireOwner();
    const files = Array.isArray(input.files) ? input.files : [];
    if (files.length < 1 || files.length > MAX_BATCH) throw new Refusal(`Add 1 to ${MAX_BATCH} screenshots at a time.`);
    const marker = await fitlabMarker();
    if (marker.kind === "refused") throw new Refusal(`Test marker refused: ${marker.reason}.`);
    const isTest = marker.kind === "test";
    const supabase = await createClient();
    const results: Registered[] = [];
    for (const f of files) {
      const w = Number(f.width);
      const h = Number(f.height);
      if (!isUploadPath(f.path, isTest) || !Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > 4096 || h > 4096) {
        results.push({ path: String(f.path), ok: false, error: "Not an upload from this page." });
        continue;
      }
      const link = await supabase.storage.from("fitlab").createSignedUrl(f.path, SIGNED_URL_SECONDS);
      if (link.error || !link.data?.signedUrl) {
        results.push({ path: f.path, ok: false, error: "The file didn't arrive. Add it again." });
        continue;
      }
      const { data, error } = await supabase.rpc("inbox_upload", {
        p_storage_path: f.path,
        p_width: w,
        p_height: h,
        p_image_url: link.data.signedUrl,
        p_marker: isTest && marker.kind === "test" ? marker.marker : null,
      });
      if (error) {
        const wait = /40 uploads in 10 minutes/.test(error.message);
        results.push({ path: f.path, ok: false, error: wait ? "That's 40 in 10 minutes. Wait a few minutes." : `Couldn't record it: ${error.message}` });
        continue;
      }
      if (input.attachPieceId) {
        const att = await supabase.rpc("piece_attach_upload", { p_piece: Number(input.attachPieceId), p_item: data as number });
        if (att.error) {
          results.push({ path: f.path, ok: true, id: data as number, error: `Added to Inspo, but not to this piece: ${att.error.message}` });
          continue;
        }
      }
      if (input.asReference) {
        const mark = await supabase.from("style_ref_marks").insert({ inbox_item_id: data as number, is_on: true });
        if (mark.error) {
          results.push({ path: f.path, ok: true, id: data as number, error: `Added, but not marked as a reference: ${mark.error.message}` });
          continue;
        }
      }
      results.push({ path: f.path, ok: true, id: data as number });
    }
    refresh();
    return { results };
  });
}

// Nudge a detected item's box (db/096 extraction_box_edits): a new row, the
// newest wins; the detection itself never changes. Boxes are 0-1000.

export async function saveBox(input: { itemId: number; box: number[] }): Promise<ActionResult> {
  return settle(async () => {
    await requireOwner();
    const itemId = Number(input.itemId);
    if (!Number.isSafeInteger(itemId) || itemId < 1) throw new Refusal("Unknown item.");
    const b = Array.isArray(input.box) ? input.box.map((v) => Math.round(Number(v))) : [];
    if (b.length !== 4 || b.some((v) => !Number.isFinite(v) || v < 0 || v > 1000) || b[0] >= b[2] || b[1] >= b[3]) {
      throw new Refusal("That box is outside the image.");
    }
    const supabase = await createClient();
    const { error } = await supabase
      .from("extraction_box_edits")
      .insert({ item_id: itemId, x0: b[0], y0: b[1], x1: b[2], y1: b[3] });
    if (error) throw new Refusal(`Couldn't save the box: ${error.message}`);
    refresh();
  });
}

// Mark or unmark an uploaded image as a style reference (Fit Lab 6.5, db/100):
// a new row, the newest wins. Style DNA rebuilds 20 minutes later.

export async function markReference(input: { inboxItemId: number; on: boolean }): Promise<ActionResult> {
  return settle(async () => {
    await requireOwner();
    const id = Number(input.inboxItemId);
    if (!Number.isSafeInteger(id) || id < 1) throw new Refusal("Unknown image.");
    const marker = await fitlabMarker();
    if (marker.kind === "refused") throw new Refusal(`Test marker refused: ${marker.reason}.`);
    const supabase = await createClient();
    const { error } = await supabase.from("style_ref_marks").insert({ inbox_item_id: id, is_on: !!input.on });
    if (error) throw new Refusal(/uploaded image/.test(error.message) ? "Only an uploaded image can be a reference." : `Couldn't save that: ${error.message}`);
    refresh();
  });
}
