"use client";

import { useState, useTransition } from "react";

import { editThing } from "@/app/(app)/lookbook/things/actions";
import { button, chip } from "@/components/ui/button";
import { SHELF_LABEL, SHELVES } from "@/lib/fitlab/things-kinds";

// A thing's edits (db/101 allows only status, shelf, category, title, brand,
// color and notes to change). Archived things leave the shelves' main view.

const field =
  "tap w-full rounded-inner border border-border bg-surface-2 px-3 text-base text-text focus-visible:outline-2 focus-visible:outline-accent";

export function ThingEdit({ id, status, shelf, notes }: { id: number; status: string; shelf: string; notes: string | null }) {
  const [busy, start] = useTransition();
  const [note, setNote] = useState(notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function save(patch: { status?: string; shelf?: string; notes?: string }) {
    start(async () => {
      const res = await editThing({ id, ...patch });
      setError(res.ok ? null : res.error);
      setSaved(res.ok);
    });
  }

  return (
    <div className="flex flex-col gap-5" aria-busy={busy}>
      <div className="flex flex-wrap gap-2">
        {([["want", "Want"], ["owned", "Own it"], ["archived", "Archive"]] as const).map(([v, l]) => (
          <button key={v} type="button" data-testid={`thing-status-${v}`} aria-pressed={status === v} className={chip(status === v)}
                  disabled={busy} onClick={() => save({ status: v })}>{l}</button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Shelf">
        {SHELVES.map((s) => (
          <button key={s} type="button" data-testid={`thing-shelf-${s}`} aria-pressed={shelf === s} className={chip(shelf === s)}
                  disabled={busy} onClick={() => save({ shelf: s })}>{SHELF_LABEL[s]}</button>
        ))}
      </div>
      <label className="flex flex-col gap-1.5">
        <span className="text-sm text-text">Notes</span>
        <textarea data-testid="thing-notes" rows={3} maxLength={1000} className={`${field} py-3`} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="flex items-center gap-3">
        <button type="button" data-testid="thing-save-notes" className={button.secondary} disabled={busy} onClick={() => save({ notes: note })}>Save notes</button>
        {saved && !busy && <span className="text-sm text-text-muted">Saved.</span>}
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </div>
  );
}
