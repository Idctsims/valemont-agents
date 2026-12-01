"use client";

import { useState, useTransition } from "react";

import { checkColours } from "@/app/(app)/lookbook/fits/colour-actions";
import { button } from "@/components/ui/button";
import type { Background, Placed } from "@/lib/fitlab/board";
import type { ColourResult, Verdict } from "@/lib/fitlab/colour";
import { colourStrip } from "@/lib/fitlab/design";
import type { BoardPiece } from "@/lib/fitlab/fits";

import { boardJpeg } from "./fit-image";
import { PieceArt } from "./fit-table";

// The colour check (Fit Lab 6.5; the redesign, Dec 1): the fit's colours as a
// strip, sized by how much of the table each covers; a stylist's verdict and
// read; each piece's role beside its colour; and a fix shown as the swap
// itself. A Rack fix swaps onto the board with a tap (the board passes onSwap);
// nothing changes without it. A saved fit's check is reused until Check again.

const VERDICT: Record<Verdict, { label: string; tone: string }> = {
  works: { label: "Works", tone: "bg-accent text-on-accent" },
  close: { label: "Close", tone: "bg-tape text-on-tape" },
  clashes: { label: "Clashes", tone: "bg-danger text-bg" },
};
const ROLE: Record<string, string> = { anchor: "Anchor", support: "Support", accent: "Accent", neutral: "Neutral" };

export type InitialCheck = { check: ColourResult; at: string; names: Record<number, string> } | null;

const when = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" })
    .format(new Date(iso));

const Swatch = ({ hex, className = "" }: { hex: string | null; className?: string }) => (
  <span aria-hidden className={`bg-swatch block rounded-tag border border-border ${className}`}
        style={hex ? ({ "--vm-swatch": hex } as React.CSSProperties) : undefined} />
);

export function ColourPanel({ layout, pieces, background, fitId = null, version = null, initial = null, onSwap }: {
  layout: Placed[]; pieces: BoardPiece[]; background: Background;
  fitId?: number | null; version?: number | null; initial?: InitialCheck;
  onSwap?: (fromPieceId: number, toPieceId: number) => void;
}) {
  const [shown, setShown] = useState<InitialCheck>(initial);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, run] = useTransition();
  const byId = new Map(pieces.map((p) => [p.id, p]));
  const names: Record<number, string> = { ...Object.fromEntries(pieces.map((p) => [p.id, p.title ?? p.category])), ...(shown?.names ?? {}) };
  const onBoard = new Set(layout.map((l) => l.piece_id));

  function check(again: boolean) {
    run(async () => {
      setError(null);
      setNote(null);
      const ids = [...new Set(layout.map((l) => l.piece_id))];
      if (ids.length < 2) return setError("Add at least 2 pieces to check their colours.");
      let image = "";
      try {
        image = await boardJpeg(layout, pieces, background);
      } catch {
        return setError("Couldn't draw the table to check it.");
      }
      const res = await checkColours({ pieceIds: ids, fitId, version, image, again });
      if (!res.ok) return setError(res.error);
      setShown({ check: res.check, at: res.at, names: res.names });
      setNote(res.reused ? "This version was checked before, so this is that answer (free)." : null);
    });
  }

  const c = shown?.check;
  const hexOf = new Map((c?.pieces ?? []).map((p) => [p.pieceId, p.hex ?? null]));
  const strip = c ? colourStrip(layout, (c.pieces ?? []).map((p) => ({ pieceId: p.pieceId, hex: p.hex }))) : [];
  return (
    <section aria-labelledby="colour-h" data-testid="colour-panel" aria-busy={busy} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="colour-h" className="font-display text-3xl text-text">Colours</h2>
        <button type="button" data-testid="colour-check" className={c ? button.secondary : button.primary} disabled={busy}
                onClick={() => check(!!c && fitId !== null)}>
          {busy ? "Checking" : c ? "Check again" : "Check colours"}
        </button>
      </div>
      {!c && !busy && !error && <p className="text-sm text-text-muted">A stylist&apos;s read on whether these colours work together.</p>}
      {c && (
        <div data-testid="colour-result" data-verdict={c.verdict} className="flex flex-col">
          {strip.length > 0 && (
            <>
              <div data-testid="colour-strip" className="flex h-6 overflow-hidden rounded-tag">
                {strip.map((s) => (
                  <span key={s.pieceId} title={names[s.pieceId]} className="bg-swatch block h-full"
                        style={{ width: `${s.share}%`, ...(s.hex ? { "--vm-swatch": s.hex } : {}) } as React.CSSProperties} />
                ))}
              </div>
              <p className="mt-1 font-mono text-xs text-text-muted">The fit&apos;s colours, by how much of it they cover</p>
            </>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span data-testid="colour-verdict" className={`inline-flex items-center rounded-pill px-3 py-1 font-mono text-xs ${VERDICT[c.verdict].tone}`}>
              {VERDICT[c.verdict].label}
            </span>
            {shown?.at && <span className="font-mono text-xs text-text-muted">Checked {when(shown.at)}</span>}
          </div>
          <p className="mt-3 font-display text-xl text-text text-pretty">{c.summary}</p>
          {c.pieces.length > 0 && (
            <ul className="mt-4 border-t border-border" data-testid="colour-pieces">
              {c.pieces.map((p) => (
                <li key={p.pieceId} className="grid grid-cols-pin items-baseline gap-2 border-b border-border py-2.5">
                  <Swatch hex={p.hex ?? null} className="size-4 translate-y-0.5" />
                  <span className="flex min-w-0 items-baseline justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block truncate text-sm text-text">{names[p.pieceId] ?? "A piece"}</span>
                      <span className="block text-sm text-text-muted">{p.note}</span>
                    </span>
                    <span className="shrink-0 font-mono text-xs text-text-muted">{ROLE[p.role] ?? p.role}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {c.fixes.length > 0 && (
            <div className="mt-4 flex flex-col gap-3" data-testid="colour-fixes">
              {c.fixes.map((f, i) => {
                const from = byId.get(f.swapPieceId);
                const to = f.rackPieceId ? byId.get(f.rackPieceId) : undefined;
                return (
                  <div key={i} data-testid="colour-fix" className="rounded-inner bg-band p-4">
                    <h3 className="font-display text-xl text-text">{c.fixes.length === 1 ? "One swap fixes it" : `Fix ${i + 1}`}</h3>
                    <div className="mt-3 grid grid-cols-swap items-center gap-2">
                      <span className="flex aspect-square items-center justify-center overflow-hidden rounded-tile bg-surface p-1">
                        {from ? <PieceArt piece={from} cutout={!!from.cutoutUrl} /> : <Swatch hex={hexOf.get(f.swapPieceId) ?? null} className="size-full" />}
                      </span>
                      <span aria-hidden className="text-center font-display text-xl text-text-muted">&rarr;</span>
                      <span className="flex aspect-square items-center justify-center overflow-hidden rounded-tile bg-surface p-1 text-center text-xs text-text-muted">
                        {to ? <PieceArt piece={to} cutout={!!to.cutoutUrl} /> : "?"}
                      </span>
                      <span className="min-w-0 text-sm text-text">
                        {names[f.swapPieceId] ?? "A piece"}
                        {f.rackPieceId ? <> for your <span className="font-semibold">{names[f.rackPieceId] ?? "Rack piece"}</span></> : f.lookFor ? <>: look for <span className="font-semibold">{f.lookFor}</span></> : ""}
                        <span className="mt-0.5 block font-mono text-xs text-text-muted">{f.rackPieceId ? "On your Rack" : "To find"}</span>
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-text-muted">{f.why}</p>
                    {f.rackPieceId && onSwap && onBoard.has(f.swapPieceId) && (
                      <button type="button" data-testid="colour-swap" className={`${button.primary} mt-3`}
                              onClick={() => onSwap(f.swapPieceId, f.rackPieceId!)}>
                        Swap it on the table
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      {note && <p data-testid="colour-note" className="text-sm text-text-muted">{note}</p>}
      {error && <p role="alert" data-testid="colour-error" className="text-sm text-danger">{error}</p>}
    </section>
  );
}
