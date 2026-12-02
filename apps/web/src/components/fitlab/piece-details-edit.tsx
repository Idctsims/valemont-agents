"use client";

import { useState, useTransition } from "react";

import { editPiece } from "@/app/(app)/lookbook/rack/actions";
import { button } from "@/components/ui/button";

// The Edit button on a piece (owner, Dec 1): its name, brand, colour and what
// it is (db/098 allows these to change; the link and source never do).

const field =
  "tap w-full rounded-inner border border-border bg-surface-2 px-3 text-base text-text placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-accent";

export function PieceDetailsEdit({ id, title, brand, color, category }: {
  id: number; title: string | null; brand: string | null; color: string | null; category: string;
}) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ title: title ?? "", brand: brand ?? "", color: color ?? "", category });
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  function save(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      const res = await editPiece({ id, ...v });
      if (!res.ok) return setError(res.error);
      setError(null);
      setOpen(false);
    });
  }

  if (!open) {
    return <button type="button" data-testid="piece-edit-open" className={button.secondary} onClick={() => setOpen(true)}>Edit details</button>;
  }
  return (
    <form onSubmit={save} data-testid="piece-edit-form" aria-busy={busy} className="flex flex-col gap-3 rounded-inner border border-border bg-surface p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {([["title", "Name", 200, "Heavyweight chore coat"], ["brand", "Brand", 120, "DXL"], ["color", "Colour", 60, "olive"],
           ["category", "What it is", 80, "coat"]] as const).map(([k, label, max, ph]) => (
          <label key={k} className="flex flex-col gap-1.5">
            <span className="text-sm text-text">{label}</span>
            <input data-testid={`piece-edit-${k}`} className={field} value={v[k]} maxLength={max} placeholder={ph}
                   onChange={(e) => setV((prev) => ({ ...prev, [k]: e.target.value }))} />
          </label>
        ))}
      </div>
      <div className="flex gap-2">
        <button type="submit" data-testid="piece-edit-save" className={button.primary} disabled={busy}>{busy ? "Saving" : "Save"}</button>
        <button type="button" className={button.ghost} disabled={busy} onClick={() => { setOpen(false); setError(null); }}>Cancel</button>
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </form>
  );
}
