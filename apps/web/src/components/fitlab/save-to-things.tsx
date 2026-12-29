"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { saveThingItem } from "@/app/(app)/lookbook/things/actions";
import type { ExtractionItem } from "@/lib/fitlab/data";
import { SHELF_LABEL, SHELVES, shelfFor, type Shelf } from "@/lib/fitlab/things-kinds";

// Save to Spaces or Gear from a screenshot's non-clothing item (db/101): the
// shelf comes from the detected kind and can be switched; the crop is its picture.

export function SaveToThings({ item, stored }: { item: ExtractionItem; stored: boolean }) {
  const [shelf, setShelf] = useState<Shelf>(shelfFor(item.kind));
  const [status, setStatus] = useState<"want" | "owned">("want");
  const [saved, setSaved] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  function save() {
    start(async () => {
      const res = await saveThingItem({ itemId: item.id, shelf, status });
      if (res.ok) {
        setSaved(res.id);
        setError(null);
      } else setError(res.error);
    });
  }

  if (!stored) {
    return <p className="text-sm text-text-muted">This photo wasn&apos;t kept, so save one from a shop instead.</p>;
  }
  if (saved) {
    return (
      <p data-testid="things-saved" className="looked-saved">
        In {SHELF_LABEL[shelf]}. <Link href={`/lookbook/things/${saved}`}>Open it</Link>
      </p>
    );
  }
  return (
    <div data-testid="save-to-things" aria-busy={busy} className="look-save">
      <div className="look-acts" role="group" aria-label="Where it goes">
        {SHELVES.map((s) => (
          <button key={s} type="button" data-testid={`things-shelf-${s}`} aria-pressed={shelf === s} className="look-soft" onClick={() => setShelf(s)}>
            {SHELF_LABEL[s]}
          </button>
        ))}
        <select aria-label="Want it or own it" className="look-pick" value={status} onChange={(e) => setStatus(e.target.value as "want" | "owned")}>
          <option value="want">I want it</option><option value="owned">I own it</option>
        </select>
        <button type="button" data-testid="save-to-things-button" className="look-go" disabled={busy} onClick={save}>
          {busy ? "Saving" : `Save to ${SHELF_LABEL[shelf]}`}
        </button>
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </div>
  );
}
