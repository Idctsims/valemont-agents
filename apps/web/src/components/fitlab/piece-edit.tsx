"use client";

import { useState, useTransition } from "react";

import { editPiece } from "@/app/(app)/lookbook/rack/actions";
import { SLOTS, SLOT_LABEL } from "@/lib/fitlab/match";

// Fix the details (owner, Dec 1 and 29): everything about a piece that may
// change (db/098: its name, brand, color, what it is, where it goes, whether
// it's yours, and a note). The link and where it came from never do.

type Values = { title: string; brand: string; color: string; category: string; slot: string; status: string; notes: string };

export function PieceEdit({ id, ...now }: {
  id: number; title: string | null; brand: string | null; color: string | null; category: string; slot: string; status: string; notes: string | null;
}) {
  const fresh = (): Values => ({ ...now, title: now.title ?? "", brand: now.brand ?? "", color: now.color ?? "", notes: now.notes ?? "" });
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<Values>(fresh);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const set = (k: keyof Values) => (e: { target: { value: string } }) => setV((prev) => ({ ...prev, [k]: e.target.value }));

  function save(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      const res = await editPiece({ id, ...v });
      setError(res.ok ? null : res.error);
      if (res.ok) setOpen(false);
    });
  }

  if (!open) {
    return (
      <>
        {now.notes && <p className="piece-note">{now.notes}</p>}
        <button type="button" data-testid="piece-edit-open" className="look-quiet" onClick={() => { setV(fresh()); setOpen(true); }}>Fix the details</button>
      </>
    );
  }
  return (
    <form onSubmit={save} data-testid="piece-edit-form" aria-busy={busy} className="look-form">
      {([["title", "Name", 200, "Heavyweight chore coat"], ["brand", "Brand", 120, "DXL"], ["color", "Color", 60, "Olive"],
         ["category", "What it is", 80, "Coat"]] as const).map(([k, label, max, ph]) => (
        <label key={k}>{label}
          <input data-testid={`piece-edit-${k}`} className="look-in" value={v[k]} maxLength={max} placeholder={ph} onChange={set(k)} />
        </label>
      ))}
      <label>Where it goes
        <select data-testid="piece-slot" className="look-pick" value={v.slot} onChange={set("slot")}>
          {SLOTS.map((s) => <option key={s} value={s}>{SLOT_LABEL[s]}</option>)}
        </select>
      </label>
      <label>Yours?
        <select data-testid="piece-status" className="look-pick" value={v.status} onChange={set("status")}>
          <option value="owned">I own it</option><option value="want">I want it</option><option value="archived">Put away</option>
        </select>
      </label>
      <label className="look-wide">A note
        <textarea data-testid="piece-notes" rows={2} maxLength={1000} className="look-in" value={v.notes} onChange={set("notes")} />
      </label>
      <div className="look-acts look-wide">
        <button type="submit" data-testid="piece-edit-save" className="look-go" disabled={busy}>{busy ? "Saving" : "Save"}</button>
        <button type="button" className="look-soft" disabled={busy} onClick={() => { setOpen(false); setError(null); }}>Cancel</button>
      </div>
      {error && <p role="alert" className="look-wide text-sm text-danger">{error}</p>}
    </form>
  );
}
