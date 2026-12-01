"use server";

import { refresh } from "next/cache";

import { Refusal, settle, type ActionResult } from "@/lib/action-result";
import { requireOwner } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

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
