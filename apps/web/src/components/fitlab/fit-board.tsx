"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";

import { prepareCutout, registerCutout, saveFit } from "@/app/(app)/lookbook/fits/actions";
import { button, chip } from "@/components/ui/button";
import { BACKGROUNDS, SEASONS, nextSpot, parseOccasions, place, type Background, type InspoImage, type Placed } from "@/lib/fitlab/board";
import type { BoardPiece } from "@/lib/fitlab/fits";
import { SLOTS, SLOT_LABEL, type Slot } from "@/lib/fitlab/match";
import { createClient } from "@/lib/supabase/client";

import { ColourPanel } from "./colour-panel";
import { exportCompare, exportFit, makeCutout, shareOrDownload } from "./fit-image";
import { BG_CLASS, BG_LABEL, PieceArt, placedStyle } from "./fit-table";
import { InspoCompare } from "./inspo-compare";

// The board (Fit Lab 6.3; owner §0.14: B, the table / flat lay). Tap a piece
// from the Rack to lay it on the table; drag it to move it; the bar under the
// table sizes, turns, layers, cuts out or removes the chosen one. Arrow keys
// move a chosen piece too. Saving writes a new version; nothing is ever
// overwritten (db/099).

const field =
  "tap w-full rounded-inner border border-border bg-surface-2 px-3 text-base text-text placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-accent";

export type BoardStart = {
  /** null: a new fit laid out in advance (6.5, from a build). */
  fitId: number | null;
  name: string;
  occasion: string[];
  season: string[];
  layout: Placed[];
  background: Background;
  /** db/107: the Inspo image shown beside the table to compare against, or null. */
  inspo: InspoImage | null;
};

const TABLE_SIZE: React.CSSProperties = { maxWidth: "min(36rem, calc(62svh * 4 / 5))" };

export function FitBoard({ palette, start }: { palette: BoardPiece[]; start: BoardStart | null }) {
  const router = useRouter();
  const table = useRef<HTMLDivElement>(null);
  const drag = useRef<{ i: number; px: number; py: number; x: number; y: number } | null>(null);
  const [pieces, setPieces] = useState<BoardPiece[]>(palette);
  const [layout, setLayout] = useState<Placed[]>(start?.layout ?? []);
  const [sel, setSel] = useState<number | null>(null);
  const [name, setName] = useState(start?.name ?? "");
  const [occasion, setOccasion] = useState((start?.occasion ?? []).join(", "));
  const [season, setSeason] = useState<string[]>(start?.season ?? []);
  const [background, setBackground] = useState<Background>(start?.background ?? "surface-2");
  const [slot, setSlot] = useState<Slot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, run] = useTransition();
  const byId = new Map(pieces.map((p) => [p.id, p]));
  const chosen = sel === null ? null : layout[sel] ?? null;
  const shelf = pieces.filter((p) => p.status !== "archived" && (!slot || p.slot === slot));

  function patch(i: number, change: Partial<Placed>) {
    setLayout((prev) => prev.map((p, k) => (k === i ? place({ ...p, ...change }) : p)));
  }

  function add(id: number) {
    if (layout.length >= 30) return setError("A fit holds at most 30 pieces.");
    setError(null);
    setLayout((prev) => [...prev, nextSpot(prev, id)]);
    setSel(layout.length);
  }

  /** 6.5: a colour fix's Rack piece, swapped in where the old one lay (the owner's tap). */
  function swap(from: number, to: number) {
    if (!byId.has(to)) return setError("That piece isn't on your Rack any more.");
    setLayout((prev) => prev.map((p) => (p.piece_id === from ? { ...p, piece_id: to, cutout: false } : p)));
  }

  function remove(i: number) {
    setLayout((prev) => prev.filter((_, k) => k !== i));
    setSel(null);
  }

  function down(e: React.PointerEvent, i: number) {
    setSel(i);
    const p = layout[i];
    drag.current = { i, px: e.clientX, py: e.clientY, x: p.x, y: p.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function move(e: React.PointerEvent) {
    const d = drag.current;
    const rect = table.current?.getBoundingClientRect();
    if (!d || !rect) return;
    patch(d.i, { x: d.x + ((e.clientX - d.px) / rect.width) * 1000, y: d.y + ((e.clientY - d.py) / rect.height) * 1000 });
  }

  function key(e: React.KeyboardEvent, i: number) {
    const step = e.shiftKey ? 50 : 10;
    const p = layout[i];
    const moves: Record<string, Partial<Placed>> = {
      ArrowLeft: { x: p.x - step }, ArrowRight: { x: p.x + step }, ArrowUp: { y: p.y - step }, ArrowDown: { y: p.y + step },
    };
    if (moves[e.key]) {
      e.preventDefault();
      patch(i, moves[e.key]);
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      remove(i);
    }
  }

  function cutout(i: number) {
    const p = layout[i];
    const piece = byId.get(p.piece_id);
    if (!piece) return;
    if (p.cutout || piece.cutoutUrl) return patch(i, { cutout: !p.cutout });
    run(async () => {
      setError(null);
      let blob: Blob | null;
      try {
        blob = await makeCutout(piece);
      } catch {
        return setError("Couldn't read that photo to cut it out.");
      }
      if (!blob) return setError("This photo's background isn't plain enough to cut out. It stays as a photo.");
      const prep = await prepareCutout({ pieceId: piece.id });
      if (!prep.ok) return setError(prep.error);
      const up = await createClient().storage.from("fitlab").upload(prep.path, blob, { contentType: "image/png", upsert: false });
      if (up.error) return setError(`Couldn't store the cutout: ${up.error.message}`);
      const reg = await registerCutout({ pieceId: piece.id, path: prep.path });
      if (!reg.ok) return setError(reg.error);
      const url = URL.createObjectURL(blob);
      setPieces((prev) => prev.map((x) => (x.id === piece.id ? { ...x, cutoutUrl: url } : x)));
      patch(i, { cutout: true });
    });
  }

  function save() {
    run(async () => {
      setError(null);
      const res = await saveFit({
        fitId: start?.fitId ?? null, name, occasion: parseOccasions(occasion), season, layout, background,
        // A new fit keeps its inspo; an edit leaves the fit's link as it is (changed on the fit's page).
        inspoId: start?.fitId ? null : start?.inspo?.id ?? null,
      });
      if (!res.ok) return setError(res.error);
      router.push(`/lookbook/fits/${res.fitId}`);
    });
  }

  function exportImage(withInspo: boolean) {
    run(async () => {
      setError(null);
      try {
        const blob = withInspo && start?.inspo?.url
          ? await exportCompare(start.inspo.url, layout, pieces, background)
          : await exportFit(layout, pieces, background);
        await shareOrDownload(blob, name || "fit");
      } catch (e) {
        setError((e as Error).message || "Couldn't make the image.");
      }
    });
  }

  return (
    <div className="flex flex-col gap-6 lg:flex-row" aria-busy={busy}>
      <div className="flex min-w-0 flex-col gap-4 lg:flex-1">
        <InspoCompare inspo={start?.inspo ?? null} frameStyle={TABLE_SIZE}>
        <div ref={table} data-testid="fit-board" onPointerMove={move} onPointerUp={() => (drag.current = null)}
             onPointerCancel={() => (drag.current = null)}
             className={`relative mx-auto aspect-4/5 w-full max-w-xl touch-none overflow-hidden rounded-inner ${BG_CLASS[background]}`}
             style={TABLE_SIZE}>
          {layout.length === 0 && (
            <p className="absolute inset-0 flex items-center justify-center p-8 text-center text-sm text-text-muted">
              Tap pieces from your Rack to lay them out here.
            </p>
          )}
          {layout.map((p, i) => {
            const piece = byId.get(p.piece_id);
            return (
              <button key={`${p.piece_id}-${i}`} type="button" data-testid="fit-piece" aria-pressed={sel === i}
                      aria-label={`${piece?.title ?? piece?.category ?? "Piece"}: drag to move, arrow keys to nudge`}
                      onPointerDown={(e) => down(e, i)} onKeyDown={(e) => key(e, i)} onFocus={() => setSel(i)}
                      className={`drop-piece absolute cursor-grab active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-accent ${sel === i ? "outline-2 outline-accent outline-dashed" : ""}`}
                      style={placedStyle(p)}>
                <PieceArt piece={piece} cutout={p.cutout} />
              </button>
            );
          })}
        </div>
        </InspoCompare>

        {chosen && sel !== null && (
          <div role="toolbar" aria-label="The chosen piece" data-testid="fit-tools" className="flex flex-wrap justify-center gap-2">
            <button type="button" className={button.secondary} onClick={() => patch(sel, { w: chosen.w - 40 })}>Smaller</button>
            <button type="button" className={button.secondary} onClick={() => patch(sel, { w: chosen.w + 40 })}>Bigger</button>
            <button type="button" className={button.secondary} onClick={() => patch(sel, { rot: chosen.rot - 15 })}>Turn left</button>
            <button type="button" className={button.secondary} onClick={() => patch(sel, { rot: chosen.rot + 15 })}>Turn right</button>
            <button type="button" className={button.secondary} onClick={() => patch(sel, { z: Math.max(...layout.map((l) => l.z)) + 1 })}>To front</button>
            <button type="button" className={button.secondary} onClick={() => patch(sel, { z: Math.max(0, Math.min(...layout.map((l) => l.z)) - 1) })}>To back</button>
            <button type="button" data-testid="fit-cutout" className={button.secondary} disabled={busy} onClick={() => cutout(sel)}>
              {chosen.cutout ? "Show the photo" : "Cut out"}
            </button>
            <button type="button" className={button.ghost} onClick={() => remove(sel)}>Remove</button>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-5 lg:w-80 lg:shrink-0">
        <section aria-labelledby="shelf-h" className="flex flex-col gap-3">
          <h2 id="shelf-h" className="font-display text-2xl text-text">Your Rack</h2>
          <div className="scroll-row -mx-1 flex gap-2 overflow-x-auto px-1">
            <button type="button" className={`${chip(!slot)} shrink-0`} onClick={() => setSlot(null)}>All</button>
            {SLOTS.map((s) => (
              <button key={s} type="button" className={`${chip(slot === s)} shrink-0`} onClick={() => setSlot(s)}>{SLOT_LABEL[s]}</button>
            ))}
          </div>
          {shelf.length === 0 ? (
            <p className="text-sm text-text-muted">
              {pieces.length === 0 ? "Your Rack is empty. Save pieces from Inspo or a link first." : "Nothing in this slot."}
            </p>
          ) : (
            <ul data-testid="fit-shelf" className="grid max-h-80 grid-cols-4 gap-2 overflow-y-auto lg:grid-cols-3">
              {shelf.map((p) => (
                <li key={p.id}>
                  <button type="button" data-testid="fit-shelf-piece" onClick={() => add(p.id)}
                          aria-label={`Add ${p.title ?? p.category}`}
                          className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-inner bg-surface-2 p-1 focus-visible:outline-2 focus-visible:outline-accent">
                    <span className="w-full"><PieceArt piece={p} cutout={!!p.cutoutUrl} /></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <ColourPanel layout={layout} pieces={pieces} background={background} onSwap={swap} />

        <section aria-labelledby="save-h" className="flex flex-col gap-3">
          <h2 id="save-h" className="font-display text-2xl text-text">Save</h2>
          <label className="flex flex-col gap-1 text-sm text-text-muted">
            Name
            <input data-testid="fit-name" className={field} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Sunday dinner" />
          </label>
          <label className="flex flex-col gap-1 text-sm text-text-muted">
            Occasions, separated by commas
            <input data-testid="fit-occasion" className={field} value={occasion} onChange={(e) => setOccasion(e.target.value)} placeholder="date night, work" />
          </label>
          <fieldset className="flex flex-wrap gap-2">
            <legend className="mb-1 text-sm text-text-muted">Season</legend>
            {SEASONS.map((s) => (
              <button key={s} type="button" aria-pressed={season.includes(s)} className={chip(season.includes(s))}
                      onClick={() => setSeason((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]))}>
                {s === "any" ? "Any season" : s[0].toUpperCase() + s.slice(1)}
              </button>
            ))}
          </fieldset>
          <fieldset className="flex flex-wrap gap-2">
            <legend className="mb-1 text-sm text-text-muted">Table</legend>
            {BACKGROUNDS.map((b) => (
              <button key={b} type="button" aria-pressed={background === b} className={chip(background === b)} onClick={() => setBackground(b)}>
                {BG_LABEL[b]}
              </button>
            ))}
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <button type="button" data-testid="fit-save" className={button.primary} disabled={busy || layout.length === 0} onClick={save}>
              {start?.fitId ? "Save a new version" : "Save the fit"}
            </button>
            <button type="button" data-testid="fit-export" className={button.secondary} disabled={busy || layout.length === 0}
                    onClick={() => exportImage(false)}>
              Export image
            </button>
            {start?.inspo?.url && (
              <button type="button" data-testid="fit-export-compare" className={button.secondary} disabled={busy || layout.length === 0}
                      onClick={() => exportImage(true)}>
                Export beside the inspo
              </button>
            )}
          </div>
          {error && <p role="alert" data-testid="fit-error" className="text-sm text-danger">{error}</p>}
        </section>
      </div>
    </div>
  );
}
