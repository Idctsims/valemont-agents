"use client";

import { useState, useTransition } from "react";

import { editPiece } from "@/app/(app)/lookbook/rack/actions";
import { button, chip } from "@/components/ui/button";
import { SLOTS, SLOT_LABEL } from "@/lib/fitlab/match";

// A piece's edits (db/098 allows only status, slot, category, title, brand,
// color and notes to change). Archived pieces leave the Rack's main view.

const field =
  "tap w-full rounded-inner border border-border bg-surface-2 px-3 text-base text-text focus-visible:outline-2 focus-visible:outline-accent";

export function PieceEdit({ id, status, slot, notes }: { id: number; status: string; slot: string; notes: string | null }) {
  const [busy, start] = useTransition();
  const [note, setNote] = useState(notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function save(patch: { status?: string; slot?: string; notes?: string }) {
    start(async () => {
      const res = await editPiece({ id, ...patch });
      setError(res.ok ? null : res.error);
      setSaved(res.ok);
    });
  }

  return (
    <div className="flex flex-col gap-5" aria-busy={busy}>
      <div className="flex flex-wrap gap-2">
        {([["want", "Want"], ["owned", "Own it"], ["archived", "Archive"]] as const).map(([v, l]) => (
          <button key={v} type="button" data-testid={`piece-status-${v}`} aria-pressed={status === v} className={chip(status === v)}
                  disabled={busy} onClick={() => save({ status: v })}>{l}</button>
        ))}
      </div>
      <label className="flex max-w-xs flex-col gap-1.5">
        <span className="text-sm text-text">Slot</span>
        <select data-testid="piece-slot" className={field} defaultValue={slot} disabled={busy} onChange={(e) => save({ slot: e.target.value })}>
          {SLOTS.map((s) => <option key={s} value={s}>{SLOT_LABEL[s]}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-sm text-text">Notes</span>
        <textarea data-testid="piece-notes" rows={3} maxLength={1000} className={`${field} py-3`} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="flex items-center gap-3">
        <button type="button" data-testid="piece-save-notes" className={button.secondary} disabled={busy} onClick={() => save({ notes: note })}>
          Save notes
        </button>
        {saved && !busy && <span className="text-sm text-text-muted">Saved.</span>}
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </div>
  );
}
