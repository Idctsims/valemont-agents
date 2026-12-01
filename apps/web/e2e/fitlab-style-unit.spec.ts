import { expect, test } from "@playwright/test";

import {
  buildCandidates,
  buildReturn,
  reuseRefusal,
  wornRefCount,
  buildableItems,
  effectiveChoices,
  needsModel,
  validateBuild,
  type RackPiece,
} from "../src/lib/fitlab/build";
import { STYLIST_RULES, checkImagePayload, checkPieceIds, validateColour } from "../src/lib/fitlab/colour";
import type { ExtractionItem } from "../src/lib/fitlab/data";
import { pageSlice, parsePageContext } from "../src/lib/wags/page-context";

// Fit Lab 6.5 (docs/fitlab_phase65.md): the pure parts of build-from-a-reference
// and the colour check. A model's ids are never trusted.

function item(id: number, kind: string, slot: string | null, idx = id): ExtractionItem {
  return { id, idx, kind, category: `${kind}-${id}`, slot, slot_flagged: false, attributes: { color: "olive" },
           brand_guess: null, confidence: {}, box: [0, 0, 10, 10], edited: false };
}

function piece(id: number, slot: string, status: RackPiece["status"] = "want"): RackPiece {
  return { id, slot, status, category: slot, title: `p${id}`, brand: null, color: "olive" };
}

test.describe("build from a reference", () => {
  test("buildable items skip furniture and slotless items, ordered head to accessories", () => {
    const items = [item(1, "clothing", "bottom"), item(2, "furniture", null), item(3, "footwear", "shoes"),
                   item(4, "clothing", "head"), item(5, "clothing", null), item(6, "accessory", "accessories")];
    expect(buildableItems(items).map((i) => i.id)).toEqual([4, 1, 3, 6]);
  });

  test("candidates are same-slot, owned before want, never archived", () => {
    const cands = buildCandidates([item(1, "clothing", "top")],
      [piece(10, "top"), piece(11, "top", "owned"), piece(12, "top", "archived"), piece(13, "bottom", "owned")]);
    expect(cands.get(1)!.map((p) => p.id)).toEqual([11, 10]);
  });

  test("an empty Rack needs no model", () => {
    const cands = buildCandidates([item(1, "clothing", "top"), item(2, "footwear", "shoes")], []);
    expect(needsModel(cands)).toBe(false);
    expect(needsModel(buildCandidates([item(1, "clothing", "top")], [piece(10, "top")]))).toBe(true);
  });

  test("validateBuild drops a piece from another slot and fills skipped rows", () => {
    const items = [item(1, "clothing", "top"), item(2, "footwear", "shoes")];
    const cands = buildCandidates(items, [piece(10, "top"), piece(11, "top"), piece(20, "shoes")]);
    const rows = validateBuild({ rows: [{ item_id: 1, piece_id: 20, alternates: [11, 20, 99], reason: "x".repeat(300) }] }, items, cands);
    expect(rows).toEqual([
      { itemId: 1, pieceId: null, alternates: [11], reason: "x".repeat(200) },
      { itemId: 2, pieceId: null, alternates: [], reason: "Nothing on your Rack for this" },
    ]);
  });

  test("rack add carries build and item only when both are positive integers", () => {
    expect(buildReturn("12", "34")).toEqual({ build: 12, item: 34 });
    for (const [b, i] of [["12", undefined], ["0", "3"], ["-1", "3"], ["1.5", "3"], ["x", "3"], [["1"], "3"]]) {
      expect(buildReturn(b, i)).toBeNull();
    }
  });

  test("a link already on the Rack can stand for a row only when it is active and in the row's slot", () => {
    expect(reuseRefusal({ status: "want", slot: "top" }, "top")).toBeNull();
    expect(reuseRefusal({ status: "owned", slot: "top" }, "top")).toBeNull();
    expect(reuseRefusal({ status: "archived", slot: "top" }, "top")).toContain("archived");
    expect(reuseRefusal({ status: "want", slot: "outer" }, "top")).toContain("an Outer piece");
  });

  test("a reference counts toward Style DNA only when it has something worn (as the worker counts)", () => {
    const items = [{ extraction_id: 1, kind: "clothing" }, { extraction_id: 2, kind: "furniture" }, { extraction_id: 3, kind: "footwear" },
                   { extraction_id: 3, kind: "clothing" }, { extraction_id: 9, kind: "clothing" }];
    expect(wornRefCount([1, 2, 3], items)).toBe(2);
    expect(wornRefCount([], items)).toBe(0);
  });

  test("effectiveChoices: the newest choice wins, excluded rows stay excluded", () => {
    const rows = [{ itemId: 1, pieceId: 10, alternates: [], reason: "" }, { itemId: 2, pieceId: 20, alternates: [], reason: "" },
                  { itemId: 3, pieceId: null, alternates: [], reason: "" }];
    const choices = [{ id: 1, item_id: 1, piece_id: 11, excluded: false }, { id: 2, item_id: 1, piece_id: 12, excluded: false },
                     { id: 3, item_id: 2, piece_id: null, excluded: true }];
    expect(effectiveChoices(rows, choices)).toEqual([
      { itemId: 1, pieceId: 12, excluded: false },
      { itemId: 2, pieceId: null, excluded: true },
      { itemId: 3, pieceId: null, excluded: false },
    ]);
  });
});

test.describe("the colour check", () => {
  const cands = new Map([["shoes", [piece(30, "shoes", "owned")]]]);
  const base = { verdict: "close", summary: "Olive anchors it.", pieces: [{ piece_id: 1, role: "anchor", note: "n" }] };

  test("validateColour drops a fix naming a piece not on the fit", () => {
    const r = validateColour({ ...base, fixes: [{ swap_piece_id: 9, rack_piece_id: 30, look_for: null, why: "w" }] },
      [{ id: 1, slot: "top" }, { id: 2, slot: "shoes" }], cands);
    expect(r.fixes).toEqual([]);
  });

  test("validateColour drops a Rack fix from another slot but keeps its colour", () => {
    const r = validateColour({ ...base, fixes: [
      { swap_piece_id: 1, rack_piece_id: 30, look_for: "cream tee", why: "w" },
      { swap_piece_id: 2, rack_piece_id: 30, look_for: null, why: "w" },
      { swap_piece_id: 1, rack_piece_id: 30, look_for: null, why: "w" },
    ] }, [{ id: 1, slot: "top" }, { id: 2, slot: "shoes" }], cands);
    expect(r.fixes).toEqual([
      { swapPieceId: 1, rackPieceId: null, lookFor: "cream tee", why: "w" },
      { swapPieceId: 2, rackPieceId: 30, lookFor: null, why: "w" },
    ]);
  });

  test("each piece's colour is kept only as #rrggbb (it lands in the strip's style)", () => {
    const r = validateColour({ ...base, pieces: [{ piece_id: 1, role: "anchor", note: "n", hex: "#5B6B3A" },
                                                 { piece_id: 2, role: "neutral", note: "n", hex: "javascript:x" }], fixes: [] },
      [{ id: 1, slot: "top" }, { id: 2, slot: "shoes" }], cands);
    expect(r.pieces.map((p) => p.hex)).toEqual(["#5b6b3a", null]);
  });

  test("works has no fixes", () => {
    const r = validateColour({ ...base, verdict: "works", fixes: [{ swap_piece_id: 2, rack_piece_id: 30, look_for: null, why: "w" }] },
      [{ id: 1, slot: "top" }, { id: 2, slot: "shoes" }], cands);
    expect(r.fixes).toEqual([]);
  });

  test("at most 3 fixes, and piece notes only for pieces on the fit", () => {
    const fix = { swap_piece_id: 1, rack_piece_id: null, look_for: "cream", why: "w" };
    const r = validateColour({ ...base, pieces: [...base.pieces, { piece_id: 7, role: "accent", note: "x" }], fixes: [fix, fix, fix, fix] },
      [{ id: 1, slot: "top" }, { id: 2, slot: "shoes" }], cands);
    expect(r.fixes.length).toBe(3);
    expect(r.pieces.map((p) => p.pieceId)).toEqual([1]);
  });

  test("the board image: base64 only, under 400 KB", () => {
    expect(checkImagePayload("QUJD".repeat(50))).toBe("QUJD".repeat(50));
    expect(checkImagePayload("QUJD".repeat(100_001))).toBeNull();
    expect(checkImagePayload("data:image/jpeg;base64," + "QUJD".repeat(50))).toBeNull();
    expect(checkImagePayload("short")).toBeNull();
    expect(checkImagePayload(42)).toBeNull();
  });

  test("a colour check needs 2 to 30 distinct pieces", () => {
    expect(checkPieceIds([3, 4])).toEqual([3, 4]);
    expect(checkPieceIds([3, 3])).toBeNull();
    expect(checkPieceIds([3])).toBeNull();
    expect(checkPieceIds(Array.from({ length: 31 }, (_, i) => i + 1))).toBeNull();
    expect(checkPieceIds([3, -1])).toBeNull();
    expect(checkPieceIds("3,4")).toBeNull();
  });

  test("STYLIST_RULES carries the six rules", () => {
    expect(STYLIST_RULES.length).toBe(6);
    expect(STYLIST_RULES.join("\n")).toContain("One anchor colour");
    expect(STYLIST_RULES.join("\n")).toContain("Tonal fits");
  });
});

test.describe("Ask Wags about this fit", () => {
  const payload = { fitlab: { about: "Fit Lab", style_dna: { summary: "s" }, recent_fits: [{ id: 12, name: "Sunday" }, { id: 13, name: "Work" }] } };

  test("a fit's page gets that fit and Style DNA", () => {
    expect(pageSlice(payload, { route: "/lookbook/fits/12", label: "Fit Lab · Sunday", pillar: "fitlab", slug: "12" }))
      .toEqual({ about: "Fit Lab", style_dna: { summary: "s" }, fit: { id: 12, name: "Sunday" } });
  });

  test("an unknown fit says it isn't in the recent fits", () => {
    const s = pageSlice(payload, { route: "/lookbook/fits/99", label: "Fit Lab · x", pillar: "fitlab", slug: "99" }) as { note?: string };
    expect(s.note).toContain("not in the recent fits");
  });

  test("fitlab is a page-context pillar, and the parser keeps it", () => {
    expect(parsePageContext({ route: "/lookbook/fits/12", label: "Fit Lab · Sunday", pillar: "fitlab", slug: "12" }))
      .toEqual({ route: "/lookbook/fits/12", label: "Fit Lab · Sunday", pillar: "fitlab", slug: "12" });
  });
});
