"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { saveThingItem } from "@/app/(app)/lookbook/things/actions";
import { button, chip } from "@/components/ui/button";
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
    return <p className="text-sm text-text-muted">This image isn&apos;t stored, so things from it can&apos;t be kept. Use Find to save one from a shop.</p>;
  }
  if (saved) {
    return (
      <p data-testid="things-saved" className="text-sm text-text">
        In {SHELF_LABEL[shelf]}. <Link href={`/lookbook/things/${saved}`} className="text-accent-ink underline underline-offset-4">Open it</Link>
      </p>
    );
  }
  return (
    <div data-testid="save-to-things" aria-busy={busy} className="flex flex-col gap-3 rounded-inner border border-border bg-surface p-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Shelf">
        {SHELVES.map((s) => (
          <button key={s} type="button" data-testid={`things-shelf-${s}`} aria-pressed={shelf === s} className={chip(shelf === s)} onClick={() => setShelf(s)}>
            {SHELF_LABEL[s]}
          </button>
        ))}
        {([["want", "Want"], ["owned", "Own it"]] as const).map(([v, l]) => (
          <button key={v} type="button" aria-pressed={status === v} className={chip(status === v)} onClick={() => setStatus(v)}>{l}</button>
        ))}
      </div>
      <div>
        <button type="button" data-testid="save-to-things-button" className={button.primary} disabled={busy} onClick={save}>
          {busy ? "Saving" : `Save to ${SHELF_LABEL[shelf]}`}
        </button>
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </div>
  );
}
