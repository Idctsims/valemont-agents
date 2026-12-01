import { z } from "zod";

import type { ExtractionItem } from "./data";
import { SLOTS, SLOT_LABEL, type Slot } from "./match";
import type { StyleDna } from "./style-types";

// Fit Lab 6.5, build a fit from a reference (docs/fitlab_phase65.md §4): the
// pure parts. Candidates are Rack pieces (owned or want, never archived) in
// the reference item's slot, owned first. A model's piece ids are never
// trusted: anything not among that item's candidates is dropped.

export const WORN = ["clothing", "footwear", "accessory"] as const;

/** What a build needs to know of a Rack piece (a PieceCard has all of it). */
export type RackPiece = {
  id: number;
  slot: string;
  status: "want" | "owned" | "archived";
  category: string;
  title: string | null;
  brand: string | null;
  color: string | null;
};

export type BuildRow = { itemId: number; pieceId: number | null; alternates: number[]; reason: string };
export type Choice = { id: number; item_id: number; piece_id: number | null; excluded: boolean };
export type Effective = { itemId: number; pieceId: number | null; excluded: boolean };

export const NOTHING = "Nothing on your Rack for this";
const REASON_MAX = 200;

/** The worn items with a slot, in slot order (head to accessories), then as detected. */
export function buildableItems(items: ExtractionItem[]): ExtractionItem[] {
  const order = (s: string | null) => SLOTS.indexOf(s as Slot);
  return items
    .filter((i) => (WORN as readonly string[]).includes(i.kind) && i.slot !== null && order(i.slot) >= 0)
    .sort((a, b) => order(a.slot) - order(b.slot) || a.idx - b.idx);
}

/** Per item id: the Rack pieces that may stand for it, owned before want. */
export function buildCandidates<P extends RackPiece>(items: ExtractionItem[], pieces: P[]): Map<number, P[]> {
  const rank = (p: RackPiece) => (p.status === "owned" ? 0 : 1);
  const out = new Map<number, P[]>();
  for (const i of items) {
    out.set(i.id, pieces.filter((p) => p.slot === i.slot && p.status !== "archived").sort((a, b) => rank(a) - rank(b)));
  }
  return out;
}

/** False when no item has a candidate: every row is "nothing in your Rack", no call needed. */
export function needsModel(cands: Map<number, RackPiece[]>): boolean {
  return [...cands.values()].some((c) => c.length > 0);
}

export const buildSchema = z.object({
  rows: z.array(z.object({
    item_id: z.number().int(),
    piece_id: z.number().int().nullable(),
    alternates: z.array(z.number().int()),
    reason: z.string(),
  })),
});

/** The model's answer, checked: ids outside an item's candidates dropped, every item given a row. */
export function validateBuild(raw: unknown, items: ExtractionItem[], cands: Map<number, RackPiece[]>): BuildRow[] {
  const parsed = buildSchema.safeParse(raw);
  const answers = new Map((parsed.success ? parsed.data.rows : []).map((r) => [r.item_id, r]));
  return items.map((i) => {
    const ok = new Set((cands.get(i.id) ?? []).map((p) => p.id));
    const a = answers.get(i.id);
    if (!a || ok.size === 0) return { itemId: i.id, pieceId: null, alternates: [], reason: NOTHING };
    const pieceId = a.piece_id !== null && ok.has(a.piece_id) ? a.piece_id : null;
    const alternates = [...new Set(a.alternates)].filter((x) => ok.has(x) && x !== pieceId).slice(0, 2);
    const reason = a.reason.trim().slice(0, REASON_MAX) || (pieceId === null ? NOTHING : "Closest match on your Rack.");
    return { itemId: i.id, pieceId, alternates, reason };
  });
}

/** The prompt: each reference item, its candidates, and Style DNA's summary. */
export function buildPrompt(items: ExtractionItem[], cands: Map<number, RackPiece[]>, dna: StyleDna | null): string {
  const lines = items.map((i) => {
    const attrs = Object.entries(i.attributes).map(([k, v]) => `${k}: ${v}`).join("; ");
    const c = (cands.get(i.id) ?? []).map((p) =>
      `    - piece ${p.id} (${p.status}): ${[p.title, p.brand, p.category, p.color && `colour ${p.color}`].filter(Boolean).join(", ")}`);
    return `item ${i.id}: ${i.category} (${i.slot})${attrs ? `, ${attrs}` : ""}\n  candidates:\n${c.length ? c.join("\n") : "    (none)"}`;
  });
  return [
    "You are a stylist rebuilding a look from a reference image using the owner's own Rack.",
    "For each reference item, choose the candidate that best recreates it: colour first, then the kind of piece, then material and fit.",
    "Choose only from that item's candidates, by piece number. If none is close, choose null. When two are equally close, prefer one marked owned.",
    "Give up to 2 runners-up from the same candidates, and one short reason (under 25 words) a person would say, naming the colour.",
    dna ? `The owner's style, for tie-breaks: ${dna.summary}` : "",
    "",
    ...lines,
  ].filter((l) => l !== "").join("\n");
}

/** Each row as the Build page and the board use it: the newest choice wins over the model's pick. */
export function effectiveChoices(rows: BuildRow[], choices: Choice[]): Effective[] {
  const latest = new Map<number, Choice>();
  for (const c of [...choices].sort((a, b) => a.id - b.id)) latest.set(c.item_id, c);
  return rows.map((r) => {
    const c = latest.get(r.itemId);
    if (!c) return { itemId: r.itemId, pieceId: r.pieceId, excluded: false };
    return { itemId: r.itemId, pieceId: c.excluded ? null : c.piece_id, excluded: c.excluded };
  });
}

/** `?build=<id>&item=<id>` on the Rack's add form, only when both are positive integers. */
export function buildReturn(build: unknown, item: unknown): { build: number; item: number } | null {
  if (typeof build !== "string" || typeof item !== "string") return null;  // a repeated parameter is an array
  const b = Number(build);
  const i = Number(item);
  return Number.isSafeInteger(b) && b > 0 && Number.isSafeInteger(i) && i > 0 ? { build: b, item: i } : null;
}

/** Why a link already on the Rack can't stand for a Build row (archived, or another slot), else null. */
export function reuseRefusal(existing: { status: string; slot: string }, slot: string): string | null {
  if (existing.status === "archived") {
    return "That link is already on your Rack as an archived piece. Restore it on its page (Rack, Archived), then choose it here.";
  }
  if (existing.slot !== slot) {
    const label = SLOT_LABEL[existing.slot as Slot] ?? existing.slot;
    return `That link is already on your Rack as ${/^[AEIOU]/.test(label) ? "an" : "a"} ${label} piece, so it can't stand for this ${SLOT_LABEL[slot as Slot] ?? slot} item. Change its slot on its page first.`;
  }
  return null;
}

/** How many reference images Style DNA can read: those with a worn item (the worker's STYLE_REFS_SQL rule). */
export function wornRefCount(refExtractionIds: number[], items: { extraction_id: number; kind: string }[]): number {
  const refs = new Set(refExtractionIds);
  return new Set(items.filter((i) => refs.has(i.extraction_id) && (WORN as readonly string[]).includes(i.kind)).map((i) => i.extraction_id)).size;
}
