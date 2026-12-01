"use server";

import { refresh } from "next/cache";
import type { z } from "zod";

import { Refusal, settle, type ActionResult } from "@/lib/action-result";
import { requireOwner } from "@/lib/auth";
import { structuredCall } from "@/lib/fitlab/ai-call";
import type { RackPiece } from "@/lib/fitlab/build";
import { checkImagePayload, checkPieceIds, colourPrompt, colourSchema, validateColour, type ColourResult } from "@/lib/fitlab/colour";
import { latestColourCheck, mentioned, pieceNames } from "@/lib/fitlab/colour-checks";
import { fitlabMarker } from "@/lib/fitlab/marker";
import { piecesByIds, rackPieces } from "@/lib/fitlab/rack";
import { currentStyleDna } from "@/lib/fitlab/style";
import { createClient } from "@/lib/supabase/server";

// The colour check (Fit Lab 6.5, db/100; docs/fitlab_phase65.md §5): a
// stylist's verdict on a fit's colours from the board's picture (sent inline,
// never stored) and what each piece is. A saved version's check is reused
// unless asked again; an unsaved board is checked every time. It advises:
// nothing here changes a fit.

// The e2e mock's colours (olive, charcoal, ecru, tan, white), built from numbers: a colour is data here.
const MOCK_HEX = [[91, 107, 58], [61, 63, 69], [239, 230, 210], [201, 164, 106], [246, 246, 242]]
  .map((c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join(""));

export async function checkColours(input: {
  pieceIds: number[]; fitId?: number | null; version?: number | null; image: string; again?: boolean;
}): Promise<ActionResult<{ check: ColourResult; at: string; reused: boolean; names: Record<number, string> }>> {
  return settle(async () => {
    const owner = await requireOwner();
    const m = await fitlabMarker();
    if (m.kind === "refused") throw new Refusal(`Test marker refused: ${m.reason}.`);
    const tests = m.kind === "test";
    const ids = checkPieceIds(input.pieceIds);
    if (!ids) throw new Refusal("Add at least 2 pieces to check their colours.");
    const fitId = input.fitId === null || input.fitId === undefined ? null : Number(input.fitId);
    const version = fitId === null ? null : Number(input.version);
    if (fitId !== null && !(Number.isSafeInteger(fitId) && fitId > 0 && Number.isSafeInteger(version) && version! > 0)) {
      throw new Refusal("Unknown fit.");
    }
    if (fitId !== null && !input.again) {
      const stored = await latestColourCheck(fitId, version!, tests);
      if (stored) return { ...stored, reused: true };
    }
    const image = checkImagePayload(input.image);
    if (!image) throw new Refusal("Couldn't read the board's picture. Try again.");

    const onFit = await piecesByIds(ids, tests);
    if (onFit.length !== ids.length) throw new Refusal("A piece on this fit isn't on your Rack.");
    const slots = new Set(onFit.map((p) => p.slot));
    const cands = new Map<string, RackPiece[]>();
    for (const p of await rackPieces(tests)) {
      if (!slots.has(p.slot) || ids.includes(p.id) || p.status === "archived") continue;
      cands.set(p.slot, [...(cands.get(p.slot) ?? []), p].slice(0, 12));
    }
    const dna = await currentStyleDna(tests);
    const supabase = await createClient();
    const answer = await structuredCall({
      supabase, ownerId: owner.id, purpose: "fitlab_colour", schema: colourSchema,
      messages: [{ role: "user", content: [
        { type: "image", image, mediaType: "image/jpeg" },
        { type: "text", text: colourPrompt(onFit, cands, dna) },
      ] }],
      check: (raw) => validateColour(raw, onFit, cands),
      mock: (): z.infer<typeof colourSchema> => {
        const swap = onFit.find((p) => cands.get(p.slot)?.length);
        return {
          verdict: swap ? "close" : "works",
          summary: "The olive anchors it and the neutrals support it; the shoes pull the eye down (mock).",
          pieces: onFit.map((p, i) => ({ piece_id: p.id, role: i === 0 ? "anchor" : "support", note: "Sits with the rest (mock).",
                                      hex: MOCK_HEX[i % MOCK_HEX.length] })),
          fixes: swap ? [{ swap_piece_id: swap.id, rack_piece_id: cands.get(swap.slot)![0].id, look_for: null, why: "Quieter, and echoes the top (mock)." }] : [],
        };
      },
      failMessage: "Couldn't check the colours this time.",
    });
    const { data, error } = await supabase.from("colour_checks").insert({
      fit_id: fitId, fit_version: version, piece_ids: ids, style_dna_id: dna?.id ?? null,
      result: answer.value, model: answer.model, ai_usage_id: answer.usageId,
    }).select("created_at").single();
    if (error) throw new Refusal(`Couldn't save the check: ${error.message}`);
    if (fitId !== null) refresh();
    return { check: answer.value, at: data.created_at as string, reused: false, names: await pieceNames(mentioned(answer.value), tests) };
  });
}
