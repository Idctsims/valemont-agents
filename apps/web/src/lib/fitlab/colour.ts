import { z } from "zod";

import type { RackPiece } from "./build";
import { safeHex } from "./design";
import type { StyleDna } from "./style-types";

// Fit Lab 6.5, the colour check (docs/fitlab_phase65.md §5): the pure parts.
// A stylist's verdict on a fit's colours. It advises; nothing changes the fit
// but the owner's tap. A fix points at a Rack piece in the same slot when one
// exists, else names the colour to look for. Ids are never trusted.

export const VERDICTS = ["works", "close", "clashes"] as const;
export const ROLES = ["anchor", "support", "accent", "neutral"] as const;
export type Verdict = (typeof VERDICTS)[number];
export type Role = (typeof ROLES)[number];

/** The stylist's rules (spec §5, the owner's to edit). */
export const STYLIST_RULES = [
  "One anchor colour; everything else supports or contrasts it on purpose.",
  "At most one loud accent.",
  "Neutrals (black, white, grey, navy, cream, tan, olive, brown) carry the fit; their temperature (warm or cool) should agree.",
  "Tonal fits (shades of one colour) are a valid choice, not a clash.",
  "Shoes and accessories either echo a colour above them or stay neutral.",
  "Lean toward the palette in the owner's Style DNA when suggesting a fix.",
];

/** The owner's five principles (fitlab_plan §0.11): background only; only colour is judged. */
const PRINCIPLES = "fit first, structure over cling, long lines, scale, honest critique";

export const colourSchema = z.object({
  verdict: z.enum(VERDICTS),
  summary: z.string(),
  // hex (the redesign, Dec 1): the piece's main colour as the picture shows it, for the colour strip.
  pieces: z.array(z.object({ piece_id: z.number().int(), role: z.enum(ROLES), note: z.string(), hex: z.string().nullable().optional() })),
  fixes: z.array(z.object({
    swap_piece_id: z.number().int(),
    rack_piece_id: z.number().int().nullable(),
    look_for: z.string().nullable(),
    why: z.string(),
  })),
});

export type ColourResult = {
  verdict: Verdict;
  summary: string;
  pieces: { pieceId: number; role: Role; note: string; hex: string | null }[];
  fixes: { swapPieceId: number; rackPieceId: number | null; lookFor: string | null; why: string }[];
};

type OnFit = { id: number; slot: string };
const cut = (s: string, n: number) => s.trim().slice(0, n);

/** The model's answer, checked against the fit and the candidates sent for each slot. */
export function validateColour(raw: unknown, onFit: OnFit[], cands: Map<string, RackPiece[]>): ColourResult {
  const d = colourSchema.parse(raw);
  const slotOf = new Map(onFit.map((p) => [p.id, p.slot]));
  const fixes: ColourResult["fixes"] = [];
  if (d.verdict !== "works") {
    for (const f of d.fixes) {
      const slot = slotOf.get(f.swap_piece_id);
      if (!slot) continue;
      const ok = (cands.get(slot) ?? []).some((p) => p.id === f.rack_piece_id);
      const rackPieceId = ok ? f.rack_piece_id : null;
      const lookFor = f.look_for && f.look_for.trim() ? cut(f.look_for, 80) : null;
      if (rackPieceId === null && lookFor === null) continue;
      fixes.push({ swapPieceId: f.swap_piece_id, rackPieceId, lookFor: rackPieceId === null ? lookFor : null, why: cut(f.why, 160) });
      if (fixes.length === 3) break;
    }
  }
  return {
    verdict: d.verdict,
    summary: cut(d.summary, 600),
    pieces: d.pieces.filter((p) => slotOf.has(p.piece_id)).map((p) => ({ pieceId: p.piece_id, role: p.role, note: cut(p.note, 160), hex: safeHex(p.hex) })),
    fixes,
  };
}

/** The prompt that goes with the board's image. */
export function colourPrompt(pieces: (RackPiece & { slot: string })[], cands: Map<string, RackPiece[]>, dna: StyleDna | null): string {
  const describe = (p: RackPiece) => [p.title, p.brand, p.category, p.color && `colour ${p.color}`].filter(Boolean).join(", ");
  const fit = pieces.map((p) => `- piece ${p.id} (${p.slot}): ${describe(p)}`);
  const rack = [...cands.entries()].flatMap(([slot, list]) =>
    list.map((p) => `- rack piece ${p.id} (${slot}, ${p.status}): ${describe(p)}`));
  return [
    "You are a stylist checking whether this fit's colours coordinate. The image is the fit laid flat; the list says what each piece is.",
    "Judge colour only. Your rules:",
    ...STYLIST_RULES.map((r) => `- ${r}`),
    `The owner's principles, as background: ${PRINCIPLES}.`,
    dna ? `The owner's Style DNA: ${dna.summary} Palette: ${dna.palette.map((c) => c.name).join(", ")}.` : "",
    "",
    "Give a verdict (works, close or clashes), two or three sentences as a stylist would say them (which colour anchors it, what supports it, what fights it and why),",
    "each piece's role (anchor, support, accent, neutral) with a short note and its main colour as a six-digit hex colour code, read from the picture, and, unless it works, up to 3 fixes.",
    "A fix names the piece to swap, and a rack piece in the same slot that fixes it if one does; otherwise null and the colour and kind to look for.",
    "",
    "The fit:",
    ...fit,
    rack.length ? "The owner's Rack (candidates for fixes, by slot):" : "The owner's Rack has nothing else in these slots.",
    ...rack,
  ].filter((l) => l !== "").join("\n");
}

/** A colour check's pieces: 2 to 30 distinct positive ids (db/100 colour_checks). */
export function checkPieceIds(ids: unknown): number[] | null {
  if (!Array.isArray(ids)) return null;
  const n = ids.map(Number);
  if (n.length < 2 || n.length > 30 || n.some((x) => !Number.isSafeInteger(x) || x < 1) || new Set(n).size !== n.length) return null;
  return n;
}

/** The board image sent inline: base64 JPEG, at most 400 KB of text. */
export const MAX_IMAGE_CHARS = 400_000;
export function checkImagePayload(b64: unknown): string | null {
  if (typeof b64 !== "string" || b64.length < 100 || b64.length > MAX_IMAGE_CHARS || !/^[A-Za-z0-9+/]+=*$/.test(b64)) return null;
  return b64;
}
