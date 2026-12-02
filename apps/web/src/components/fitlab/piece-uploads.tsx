"use client";

import { useState, useTransition } from "react";

import { pieceFromUpload } from "@/app/(app)/lookbook/rack/actions";
import { button } from "@/components/ui/button";
import { fromUpload } from "@/lib/fitlab/piece-edit";
import type { PieceUpload } from "@/lib/fitlab/piece-uploads";

import { money } from "./piece-image";

// The screenshots added to this piece (db/101 piece_uploads): each one's
// status while it's read, then what it showed and the two things it can give
// the piece: its price and sizes, and a photo. Nothing is taken without a tap.

const when = (iso: string) =>
  iso ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }).format(new Date(iso)) : "";

export function PieceUploads({ pieceId, uploads }: { pieceId: number; uploads: PieceUpload[] }) {
  const [done, setDone] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, run] = useTransition();
  if (uploads.length === 0) return null;

  function take(itemId: number, details: boolean, photo: boolean, label: string) {
    run(async () => {
      setError(null);
      const res = await pieceFromUpload({ pieceId, itemId, details, photo });
      if (!res.ok) return setError(res.error);
      setDone((prev) => ({ ...prev, [itemId]: label }));
    });
  }

  return (
    <section aria-labelledby="piece-uploads-h" data-testid="piece-uploads" aria-busy={busy} className="flex flex-col gap-3">
      <h2 id="piece-uploads-h" className="font-display text-2xl text-text">Screenshots of this piece</h2>
      <ul className="flex flex-col gap-3">
        {uploads.map((u) => {
          const can = fromUpload(u.page);
          const read = [u.page?.title, money(u.page?.price ?? null, u.page?.currency ?? null), u.page?.sizes.length ? `sizes ${u.page.sizes.map((s) => s.label).join(", ")}` : null]
            .filter(Boolean).join(" · ");
          return (
            <li key={u.itemId} data-testid="piece-upload" data-status={u.status} className="grid grid-cols-swap items-start gap-3 rounded-inner border border-border p-3">
              <span className="relative block aspect-square overflow-hidden rounded-tile bg-surface-2">
                {u.imageUrl && (
                  // A signed, private, 10-minute link from our own bucket: next/image can't optimize it.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={u.imageUrl} alt="" className="absolute inset-0 size-full object-cover" />
                )}
              </span>
              <span className="col-span-3 flex min-w-0 flex-col gap-1.5 text-sm">
                <span className="font-mono text-xs text-text-muted">{when(u.at)}</span>
                {u.status === "detected" ? (
                  <>
                    <span className="text-text">{read || "No product page was read from it."}</span>
                    {done[u.itemId] ? (
                      <span data-testid="piece-upload-done" className="text-text-muted">{done[u.itemId]}</span>
                    ) : (
                      <span className="flex flex-wrap gap-1">
                        {can.details && (
                          <button type="button" data-testid="piece-upload-details" className={button.secondary} disabled={busy}
                                  onClick={() => take(u.itemId, true, false, "Price and sizes added.")}>Use its price and sizes</button>
                        )}
                        <button type="button" data-testid="piece-upload-photo" className={button.ghost} disabled={busy}
                                onClick={() => take(u.itemId, false, true, "Added as a photo.")}>Add as a photo</button>
                      </span>
                    )}
                  </>
                ) : (
                  <span className={u.status === "queued" ? "text-text-muted" : "text-danger"}>
                    {u.status === "queued" ? "Reading it (about a minute). Reload to see what it shows." : `${u.status === "stuck" ? "Stuck" : "Failed"}: ${u.reason ?? "unknown"}`}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </section>
  );
}
