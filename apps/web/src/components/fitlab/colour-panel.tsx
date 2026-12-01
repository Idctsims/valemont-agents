"use client";

import { useState, useTransition } from "react";

import { checkColours } from "@/app/(app)/lookbook/fits/colour-actions";
import { button } from "@/components/ui/button";
import type { Background, Placed } from "@/lib/fitlab/board";
import type { ColourResult, Verdict } from "@/lib/fitlab/colour";
import type { BoardPiece } from "@/lib/fitlab/fits";

import { boardJpeg } from "./fit-image";

// The colour check (Fit Lab 6.5): Check colours sends the table's picture and
// what each piece is to the stylist; the answer shows here. A fix that names a
// Rack piece can be swapped onto the board with a tap (the board passes
// onSwap); nothing changes without that tap. A saved fit's check is reused
// until Check again.

const VERDICT: Record<Verdict, { label: string; tone: string }> = {
  works: { label: "Works", tone: "bg-hit-fill text-hit border-transparent" },
  close: { label: "Close", tone: "border-accent text-accent" },
  clashes: { label: "Clashes", tone: "bg-dead-fill text-dead border-transparent" },
};
const ROLE: Record<string, string> = { anchor: "Anchor", support: "Support", accent: "Accent", neutral: "Neutral" };

export type InitialCheck = { check: ColourResult; at: string; names: Record<number, string> } | null;

const when = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" })
    .format(new Date(iso));

export function ColourPanel({ layout, pieces, background, fitId = null, version = null, initial = null, onSwap }: {
  layout: Placed[]; pieces: BoardPiece[]; background: Background;
  fitId?: number | null; version?: number | null; initial?: InitialCheck;
  onSwap?: (fromPieceId: number, toPieceId: number) => void;
}) {
  const [shown, setShown] = useState<InitialCheck>(initial);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, run] = useTransition();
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
  return (
    <section aria-labelledby="colour-h" data-testid="colour-panel" aria-busy={busy} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="colour-h" className="font-display text-2xl text-text">Colours</h2>
        <div className="flex gap-2">
          <button type="button" data-testid="colour-check" className={c ? button.secondary : button.primary} disabled={busy}
                  onClick={() => check(!!c && fitId !== null)}>
            {busy ? "Checking" : c ? "Check again" : "Check colours"}
          </button>
        </div>
      </div>
      {!c && !busy && !error && <p className="text-sm text-text-muted">A stylist&apos;s read on whether these colours work together.</p>}
      {c && (
        <div data-testid="colour-result" data-verdict={c.verdict} className="flex flex-col gap-3 rounded-card border border-border bg-surface p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span data-testid="colour-verdict" className={`inline-flex items-center rounded-pill border px-3 py-1 text-sm ${VERDICT[c.verdict].tone}`}>
              {VERDICT[c.verdict].label}
            </span>
            {shown?.at && <span className="font-mono text-xs text-text-muted">{when(shown.at)}</span>}
          </div>
          <p className="text-base text-text">{c.summary}</p>
          {c.pieces.length > 0 && (
            <ul className="border-t border-border" data-testid="colour-pieces">
              {c.pieces.map((p) => (
                <li key={p.pieceId} className="flex flex-col gap-0.5 border-b border-border py-2">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 truncate text-sm text-text">{names[p.pieceId] ?? "A piece"}</span>
                    <span className="label-mono text-text-muted">{ROLE[p.role] ?? p.role}</span>
                  </span>
                  <span className="text-sm text-text-muted">{p.note}</span>
                </li>
              ))}
            </ul>
          )}
          {c.fixes.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="text-sm text-text">To fix it</h3>
              <ul className="flex flex-col gap-2" data-testid="colour-fixes">
                {c.fixes.map((f, i) => (
                  <li key={i} data-testid="colour-fix" className="flex flex-col gap-2 rounded-inner border border-border p-3">
                    <span className="text-sm text-text">
                      Swap {names[f.swapPieceId] ?? "a piece"}
                      {f.rackPieceId ? ` for ${names[f.rackPieceId] ?? "a Rack piece"}` : f.lookFor ? `: look for ${f.lookFor}` : ""}.
                    </span>
                    <span className="text-sm text-text-muted">{f.why}</span>
                    {f.rackPieceId && onSwap && onBoard.has(f.swapPieceId) && (
                      <span>
                        <button type="button" data-testid="colour-swap" className={button.secondary}
                                onClick={() => onSwap(f.swapPieceId, f.rackPieceId!)}>
                          Swap it on the table
                        </button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {note && <p data-testid="colour-note" className="text-sm text-text-muted">{note}</p>}
      {error && <p role="alert" data-testid="colour-error" className="text-sm text-danger">{error}</p>}
    </section>
  );
}
