"use server";

import { randomUUID } from "node:crypto";

import { refresh } from "next/cache";

import { Refusal, settle, type ActionResult } from "@/lib/action-result";
import { requireOwner } from "@/lib/auth";
import { BACKGROUNDS, SEASONS, place, type Background, type Placed } from "@/lib/fitlab/board";
import { fitlabMarker } from "@/lib/fitlab/marker";
import { createClient } from "@/lib/supabase/server";

// Fits' actions (Fit Lab 6.3, db/099), under the owner's session:
//   saveFit        fit_save(): a new fit, or a new version of one. The slots
//                  and the total are taken by the database, never sent.
//   setArchived    a fit is archived or restored, never deleted.
//   prepareCutout  where a piece's cutout goes (pieces/, the existing policy).
//   registerCutout the uploaded cutout recorded (append-only).

async function marker() {
  const m = await fitlabMarker();
  if (m.kind === "refused") throw new Refusal(`Test marker refused: ${m.reason}.`);
  return m;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export async function saveFit(input: {
  fitId: number | null; name: string; occasion: string[]; season: string[]; layout: Placed[]; background: Background;
}): Promise<ActionResult<{ fitId: number; version: number }>> {
  return settle(async () => {
    await requireOwner();
    const name = String(input.name ?? "").trim().slice(0, 80);
    if (!name) throw new Refusal("Give the fit a name.");
    if (!Array.isArray(input.layout) || input.layout.length === 0) throw new Refusal("Put at least one piece on the table.");
    if (input.layout.length > 30) throw new Refusal("A fit holds at most 30 pieces.");
    if (!BACKGROUNDS.includes(input.background)) throw new Refusal("Pick a background.");
    const season = (input.season ?? []).filter((s) => (SEASONS as readonly string[]).includes(s));
    const occasion = [...new Set((input.occasion ?? []).map((t) => String(t).trim().slice(0, 30)).filter(Boolean))].slice(0, 6);
    const layout = input.layout.map((p) => place(p));
    const fitId = input.fitId === null ? null : Number(input.fitId);
    if (fitId !== null && (!Number.isSafeInteger(fitId) || fitId < 1)) throw new Refusal("Unknown fit.");
    const m = await marker();
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("fit_save", {
      p_fit_id: fitId, p_name: name, p_occasion: occasion, p_season: season, p_layout: layout,
      p_background: input.background, p_marker: m.kind === "test" ? m.marker : null,
    });
    if (error) throw new Refusal(`Couldn't save the fit: ${error.message.replace(/^fit_save: /, "")}`);
    refresh();
    const out = data as { fit_id: number; version: number };
    return { fitId: out.fit_id, version: out.version };
  });
}

export async function setArchived(input: { fitId: number; archived: boolean }): Promise<ActionResult> {
  return settle(async () => {
    await requireOwner();
    const id = Number(input.fitId);
    if (!Number.isSafeInteger(id) || id < 1) throw new Refusal("Unknown fit.");
    const supabase = await createClient();
    const { error } = await supabase.from("fits").update({ archived: !!input.archived }).eq("id", id);
    if (error) throw new Refusal(`Couldn't change that: ${error.message}`);
    refresh();
  });
}

export async function prepareCutout(input: { pieceId: number }): Promise<ActionResult<{ path: string }>> {
  return settle(async () => {
    await requireOwner();
    const id = Number(input.pieceId);
    if (!Number.isSafeInteger(id) || id < 1) throw new Refusal("Unknown piece.");
    const m = await marker();
    return { path: `pieces/${m.kind === "test" ? "test/" : ""}${randomUUID()}/cut-0.png` };
  });
}

export async function registerCutout(input: { pieceId: number; path: string }): Promise<ActionResult> {
  return settle(async () => {
    await requireOwner();
    const id = Number(input.pieceId);
    if (!Number.isSafeInteger(id) || id < 1) throw new Refusal("Unknown piece.");
    const m = await marker();
    const ok = new RegExp(`^pieces/${m.kind === "test" ? "test/" : ""}${UUID}/cut-0\\.png$`).test(String(input.path));
    if (!ok) throw new Refusal("That isn't a cutout's path.");
    const supabase = await createClient();
    const { error } = await supabase.from("piece_cutouts").insert({ piece_id: id, storage_path: input.path, method: "floodfill" });
    if (error) throw new Refusal(`Couldn't keep the cutout: ${error.message}`);
  });
}
