"use client";

import { useState, useTransition } from "react";

import { pieceFromUpload } from "@/app/(app)/lookbook/rack/actions";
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
    <section aria-label="Photos you added" data-testid="piece-uploads" aria-busy={busy} className="piece-ups">
      <ul>
        {uploads.map((u) => {
          const can = fromUpload(u.page);
          const read = [u.page?.title, money(u.page?.price ?? null, u.page?.currency ?? null), u.page?.sizes.length ? `sizes ${u.page.sizes.map((s) => s.label).join(", ")}` : null]
            .filter(Boolean).join(", ");
          return (
            <li key={u.itemId} data-testid="piece-upload" data-status={u.status}>
              {u.imageUrl ? (
                // A signed, private, 10-minute link from our own bucket: next/image can't optimize it.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={u.imageUrl} alt="" />
              ) : <span className="found-none" />}
              <div>
                {u.status === "detected" ? (
                  <>
                    <p>{read || "A photo, no shop page in it."} <small>{when(u.at)}</small></p>
                    {done[u.itemId] ? <p data-testid="piece-upload-done">{done[u.itemId]}</p> : (
                      <span className="found-acts">
                        {can.details && (
                          <button type="button" data-testid="piece-upload-details" disabled={busy}
                                  onClick={() => take(u.itemId, true, false, "Price and sizes added.")}>Use its price and sizes</button>
                        )}
                        <button type="button" data-testid="piece-upload-photo" disabled={busy}
                                onClick={() => take(u.itemId, false, true, "Added as a photo.")}>Add as a photo</button>
                      </span>
                    )}
                  </>
                ) : (
                  <p className={u.status === "queued" ? "" : "text-danger"}>
                    {u.status === "queued" ? "Looking it over. Come back in a minute." : `${u.status === "stuck" ? "Stuck" : "Didn't work"}: ${u.reason ?? "try it again"}`}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </section>
  );
}
