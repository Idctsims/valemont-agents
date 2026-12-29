"use client";

import { ArrowClockwise, ArrowCounterClockwise, ArrowLineDown, ArrowLineUp, ImageSquare, Minus, Plus, Scissors, Trash } from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";

import { saveFit } from "@/app/(app)/lookbook/fits/actions";
import { BACKGROUNDS, SEASONS, openPlaces, parseOccasions, place, spotFor, type Background, type InspoImage, type Placed } from "@/lib/fitlab/board";
import type { BoardPiece } from "@/lib/fitlab/fits";
import { SLOTS, type Slot } from "@/lib/fitlab/match";

import { ColourPanel } from "./colour-panel";
import { exportCompare, exportFit, shareOrDownload } from "./fit-image";
import { Bed, Laid, QUILT_LABEL, placedStyle } from "./fit-table";
import { InspoCompare } from "./inspo-compare";
import { PieceCut } from "./piece-cut";

// The board (Fit Lab 6.3; on the bed since the redesign, Dec 29). Tap an empty
// place, then a piece, and it lies there; tap a piece on the bed to swap it, or
// drag it. The bar under the bed sizes, turns and layers the chosen one. Arrow keys
// move a chosen piece too. Saving writes a new version; nothing is ever
// overwritten (db/099).

const field =
  "tap w-full rounded-inner border border-border bg-surface px-3 text-base text-text placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-accent";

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

const PLACE: Record<Slot, string> = { head: "Hat", outer: "Layer", top: "Top", bottom: "Bottoms", shoes: "Shoes", accessories: "Extras" };
const PLACES: Record<Slot, string> = { head: "Hats", outer: "Layers", top: "Tops", bottom: "Bottoms", shoes: "Shoes", accessories: "Extras" };

export function FitBoard({ palette, start }: { palette: BoardPiece[]; start: BoardStart | null }) {
  const router = useRouter();
  const table = useRef<HTMLDivElement>(null);
  const drag = useRef<{ i: number; px: number; py: number; x: number; y: number } | null>(null);
  const pieces = palette;
  const [layout, setLayout] = useState<Placed[]>(start?.layout ?? []);
  const [sel, setSel] = useState<number | null>(null);
  const [name, setName] = useState(start?.name ?? "");
  const [occasion, setOccasion] = useState((start?.occasion ?? []).join(", "));
  const [season, setSeason] = useState<string[]>(start?.season ?? []);
  const [background, setBackground] = useState<Background>(start?.background ?? "surface-2");
  const [slot, setSlot] = useState<Slot | null>(null);
  /** The chosen piece was tapped on the bed: the next one picked takes its place. */
  const [swapping, setSwapping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, run] = useTransition();
  const byId = new Map(pieces.map((p) => [p.id, p]));
  const chosen = sel === null ? null : layout[sel] ?? null;
  const shelf = pieces.filter((p) => p.status !== "archived" && (!slot || p.slot === slot));

  function patch(i: number, change: Partial<Placed>) {
    setLayout((prev) => prev.map((p, k) => (k === i ? place({ ...p, ...change }) : p)));
  }

  /** A piece picked from the list: laid in its own place, or put where the piece you tapped on the bed lies. */
  function add(id: number) {
    const piece = byId.get(id);
    if (!piece) return;
    setError(null);
    if (swapping && sel !== null && layout[sel]) {
      setSwapping(false);
      return patch(sel, { piece_id: id, cutout: true });
    }
    if (layout.length >= 30) return setError("A fit holds at most 30 pieces.");
    const next = [...layout, spotFor(layout.map((l) => ({ placed: l, slot: byId.get(l.piece_id)?.slot ?? "" })), piece)];
    setLayout(next);
    setSel(layout.length);
    // Dressing the bed part by part: on to the next empty place.
    if (slot) setSlot((openPlaces(next.map((l) => byId.get(l.piece_id)?.slot ?? ""))[0]?.slot as Slot | undefined) ?? slot);
  }

  function choose(i: number) {
    setSel(i);
    setSwapping(true);
    const s = byId.get(layout[i].piece_id)?.slot as Slot | undefined;
    if (s) setSlot(s);
  }

  /** 6.5: a colour fix's Rack piece, swapped in where the old one lay (the owner's tap). */
  function swap(from: number, to: number) {
    if (!byId.has(to)) return setError("That piece isn't on your Rack any more.");
    setLayout((prev) => prev.map((p) => (p.piece_id === from ? { ...p, piece_id: to, cutout: true } : p)));
  }

  function remove(i: number) {
    setLayout((prev) => prev.filter((_, k) => k !== i));
    setSel(null);
    setSwapping(false);
  }

  function down(e: React.PointerEvent, i: number) {
    choose(i);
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

  const open = openPlaces(layout.map((l) => byId.get(l.piece_id)?.slot ?? ""));
  return (
    <div className={start?.inspo ? "fit-both" : "fit-split"} aria-busy={busy}>
      <div className="flex min-w-0 flex-col gap-4">
        <InspoCompare inspo={start?.inspo ?? null}>
          <Bed>
            <div ref={table} data-testid="fit-board" onPointerMove={move} onPointerUp={() => (drag.current = null)}
                 onPointerCancel={() => (drag.current = null)}
                 onPointerDown={(e) => { if (e.target === e.currentTarget) { setSel(null); setSwapping(false); } }}
                 className={`quilt quilt-${background} touch-none`}>
              {open.map((o) => (
                <button key={o.slot} type="button" data-testid="fit-place" aria-pressed={slot === o.slot} className="bed-place"
                        style={{ left: `${o.x / 10}%`, top: `${o.y / 10}%` }}
                        onClick={() => { setSlot(o.slot as Slot); setSel(null); setSwapping(false); }}>
                  + {PLACE[o.slot as Slot]}
                </button>
              ))}
              {layout.map((p, i) => {
                const piece = byId.get(p.piece_id);
                return (
                  <button key={`${p.piece_id}-${i}`} type="button" data-testid="fit-piece" aria-pressed={sel === i}
                          aria-label={`${piece?.title ?? piece?.category ?? "Piece"}: drag to move, arrow keys to nudge`}
                          onPointerDown={(e) => down(e, i)} onKeyDown={(e) => key(e, i)} onFocus={() => { if (sel !== i) choose(i); }}
                          className={`laid cursor-grab active:cursor-grabbing ${sel === i ? "laid-on" : ""}`}
                          style={placedStyle(p)}>
                    <Laid piece={piece} cutout={p.cutout} />
                  </button>
                );
              })}
            </div>
          </Bed>
        </InspoCompare>

        {chosen && sel !== null && (
          <div role="toolbar" aria-label="The chosen piece" data-testid="fit-tools" className="bed-tools">
            <button type="button" onClick={() => patch(sel, { w: chosen.w - 40 })}><Minus aria-hidden size={18} />Smaller</button>
            <button type="button" onClick={() => patch(sel, { w: chosen.w + 40 })}><Plus aria-hidden size={18} />Bigger</button>
            <button type="button" onClick={() => patch(sel, { rot: chosen.rot - 15 })}><ArrowCounterClockwise aria-hidden size={18} />Turn left</button>
            <button type="button" onClick={() => patch(sel, { rot: chosen.rot + 15 })}><ArrowClockwise aria-hidden size={18} />Turn right</button>
            <button type="button" onClick={() => patch(sel, { z: Math.max(...layout.map((l) => l.z)) + 1 })}><ArrowLineUp aria-hidden size={18} />To front</button>
            <button type="button" onClick={() => patch(sel, { z: Math.max(0, Math.min(...layout.map((l) => l.z)) - 1) })}><ArrowLineDown aria-hidden size={18} />To back</button>
            <button type="button" data-testid="fit-cutout" onClick={() => patch(sel, { cutout: !chosen.cutout })}>
              {chosen.cutout ? <ImageSquare aria-hidden size={18} /> : <Scissors aria-hidden size={18} />}{chosen.cutout ? "Show the photo" : "Cut it out"}
            </button>
            <button type="button" onClick={() => remove(sel)}><Trash aria-hidden size={18} />Take it off</button>
          </div>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-7">
        <section aria-labelledby="shelf-h">
          <h2 id="shelf-h" className="font-display text-3xl">{slot ? `${swapping ? "Swap" : "Pick"} the ${PLACE[slot].toLowerCase()}` : "Pick a piece"}</h2>
          <div className="look-chips">
            <button type="button" aria-pressed={!slot} onClick={() => setSlot(null)}>All</button>
            {SLOTS.filter((s) => pieces.some((p) => p.slot === s && p.status !== "archived")).map((s) => (
              <button key={s} type="button" aria-pressed={slot === s} onClick={() => { setSlot(s); setSwapping(false); }}>{PLACES[s]}</button>
            ))}
          </div>
          {shelf.length === 0 ? (
            <p className="mt-3 text-base text-text-muted">
              {slot ? `Nothing for this yet. ` : "Your closet is empty. "}
              <Link href="/lookbook/rack?adding=1#link-form" className="text-accent-ink underline underline-offset-4">Add a piece</Link>
            </p>
          ) : (
            <ul data-testid="fit-shelf" className="look-row fit-shelf">
              {shelf.map((p) => (
                <li key={p.id}>
                  <button type="button" data-testid="fit-shelf-piece" onClick={() => add(p.id)} aria-label={`${swapping ? "Swap in" : "Add"} ${p.title ?? p.category}`} className="hunt text-left">
                    <span><PieceCut piece={p} /></span>
                    <b>{p.title ?? p.category}</b>
                    {p.status === "want" ? "You want this" : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {layout.length > 1 && <ColourPanel layout={layout} pieces={pieces} onSwap={swap} />}

        {layout.length > 0 && (
          <section aria-labelledby="save-h" className="flex flex-col gap-4">
            <h2 id="save-h" className="font-display text-3xl">{start?.fitId ? "Keep the change" : "Name it"}</h2>
            <label className="flex flex-col gap-1 text-sm text-text-muted">
              Name
              <input data-testid="fit-name" className={field} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Boots and burgundy" />
            </label>
            <label className="flex flex-col gap-1 text-sm text-text-muted">
              Good for, separated by commas
              <input data-testid="fit-occasion" className={field} value={occasion} onChange={(e) => setOccasion(e.target.value)} placeholder="Dinner, work" />
            </label>
            <fieldset>
              <legend className="text-sm text-text-muted">Season</legend>
              <div className="look-chips">
                {SEASONS.map((s) => (
                  <button key={s} type="button" aria-pressed={season.includes(s)}
                          onClick={() => setSeason((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]))}>
                    {s === "any" ? "Any season" : s[0].toUpperCase() + s.slice(1)}
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="text-sm text-text-muted">Quilt</legend>
              <div className="quilt-picks">
                {BACKGROUNDS.map((b) => (
                  <button key={b} type="button" aria-label={QUILT_LABEL[b]} title={QUILT_LABEL[b]} aria-pressed={background === b}
                          className={`quilt-pick quilt-${b}`} onClick={() => setBackground(b)} />
                ))}
              </div>
            </fieldset>
            <div className="look-acts">
              <button type="button" data-testid="fit-save" className="look-go" disabled={busy} onClick={save}>
                {busy ? "Saving" : "Save this fit"}
              </button>
              <button type="button" data-testid="fit-export" className="look-soft" disabled={busy} onClick={() => exportImage(false)}>Share a picture</button>
              {start?.inspo?.url && (
                <button type="button" data-testid="fit-export-compare" className="look-soft" disabled={busy} onClick={() => exportImage(true)}>
                  Share it beside the look
                </button>
              )}
            </div>
            {start?.fitId && <p className="text-sm text-text-muted">The version before this one stays.</p>}
          </section>
        )}
        {error && <p role="alert" data-testid="fit-error" className="text-sm text-danger">{error}</p>}
      </div>
    </div>
  );
}
