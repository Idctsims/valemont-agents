"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { buildFromReference, chooseRow } from "@/app/(app)/lookbook/build/actions";
import { button, chip } from "@/components/ui/button";
import type { BuildView } from "@/lib/fitlab/builds";
import { SLOT_LABEL, type Slot } from "@/lib/fitlab/match";

import { FindIt } from "./find-it";
import { PieceImageView } from "./piece-image";

// The Build page's rows (Fit Lab 6.5): each worn item of the reference, the
// Rack piece standing for it (or nothing), switch or leave it out. Every edit
// is saved as it is made (db/100 fit_build_choices), so leaving the page (Save
// to Rack does) loses nothing. Find runs only on a tap (6.4's guard and cache).

export function BuildRows({ view }: { view: BuildView }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, run] = useTransition();
  const [finding, setFinding] = useState<number | null>(null);
  const chosen = view.rows.filter((r) => !r.effective.excluded && r.effective.pieceId !== null).length;

  function choose(itemId: number, pieceId: number | null, excluded: boolean) {
    run(async () => {
      setError(null);
      const res = await chooseRow({ buildId: view.id, itemId, pieceId, excluded });
      if (!res.ok) setError(res.error);
    });
  }

  function rebuild() {
    run(async () => {
      setError(null);
      const res = await buildFromReference({ extractionId: view.extractionId, again: true });
      if (!res.ok) return setError(res.error);
      router.push(`/lookbook/build/${res.buildId}`);
    });
  }

  return (
    <div className="flex flex-col gap-6" aria-busy={busy}>
      <ul className="flex flex-col gap-4" data-testid="build-rows">
        {view.rows.map((r) => {
          const piece = r.options.find((p) => p.id === r.effective.pieceId) ?? null;
          const crop = { url: view.detail.imageUrl ?? "", crop: r.item.box, width: view.detail.width, height: view.detail.height };
          return (
            <li key={r.item.id} data-testid="build-row" data-excluded={r.effective.excluded} data-piece={r.effective.pieceId ?? ""}
                className={`rounded-card border bg-surface p-4 sm:p-5 ${r.effective.excluded ? "border-border opacity-60" : "border-border"}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-display text-2xl text-text">{r.item.category}</h2>
                <span className="label-mono text-text-muted">{SLOT_LABEL[r.item.slot as Slot] ?? r.item.slot}</span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <figure className="flex flex-col gap-1">
                  <PieceImageView image={view.detail.imageUrl ? crop : null} alt={`The reference's ${r.item.category}`} className="aspect-square rounded-inner" />
                  <figcaption className="text-xs text-text-muted">In the reference</figcaption>
                </figure>
                <figure className="flex flex-col gap-1">
                  {piece ? (
                    <PieceImageView image={piece.image} alt={piece.title ?? piece.category} className="aspect-square rounded-inner" />
                  ) : (
                    <div className="flex aspect-square items-center justify-center rounded-inner border border-dashed border-border p-3 text-center text-sm text-text-muted">
                      {r.effective.excluded ? "Left out" : "Nothing in your Rack for this"}
                    </div>
                  )}
                  <figcaption className="text-xs text-text-muted">
                    {piece ? `${piece.title ?? piece.category}${piece.status === "owned" ? " (owned)" : ""}` : "From your Rack"}
                  </figcaption>
                </figure>
              </div>
              {!r.effective.excluded && r.effective.pieceId === r.model.pieceId && r.model.pieceId !== null && (
                <p data-testid="build-reason" className="mt-3 text-sm text-text">{r.model.reason}</p>
              )}
              {r.options.length > 0 && (
                <div className="scroll-row mt-3 flex gap-2 overflow-x-auto" role="group" aria-label={`Rack pieces for the ${r.item.category}`}>
                  {r.options.map((p) => (
                    <button key={p.id} type="button" data-testid="build-option" aria-pressed={p.id === r.effective.pieceId && !r.effective.excluded}
                            className={`${chip(p.id === r.effective.pieceId && !r.effective.excluded)} shrink-0`} disabled={busy}
                            onClick={() => choose(r.item.id, p.id, false)}>
                      {p.title ?? p.category}{p.color ? `, ${p.color}` : ""}
                    </button>
                  ))}
                </div>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                {r.effective.excluded ? (
                  (r.model.pieceId ?? r.options[0]?.id) !== undefined && (
                    <button type="button" data-testid="build-include" className={button.ghost} disabled={busy}
                            onClick={() => choose(r.item.id, (r.model.pieceId ?? r.options[0].id), false)}>
                      Put it back
                    </button>
                  )
                ) : r.effective.pieceId !== null && (
                  <button type="button" data-testid="build-exclude" className={button.ghost} disabled={busy}
                          onClick={() => choose(r.item.id, null, true)}>
                    Leave it out
                  </button>
                )}
                <button type="button" data-testid="build-find" aria-expanded={finding === r.item.id} className={button.ghost}
                        onClick={() => setFinding(finding === r.item.id ? null : r.item.id)}>
                  {finding === r.item.id ? "Hide the shops" : "Find one to buy"}
                </button>
              </div>
              {finding === r.item.id && (
                <div className="mt-4 border-t border-border pt-4">
                  <FindIt item={r.item} box={r.item.box} imageUrl={view.detail.imageUrl} heading="Find one to buy"
                          saveHref={(link) => `/lookbook/rack?add=${encodeURIComponent(link)}&build=${view.id}&item=${r.item.id}`} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" data-testid="build-error" className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {chosen > 0 ? (
          <Link href={`/lookbook/fits/new?build=${view.id}`} data-testid="build-open-table" className={button.primary}>
            Open on the table ({chosen === 1 ? "1 piece" : `${chosen} pieces`})
          </Link>
        ) : (
          <p className="text-sm text-text-muted">Nothing chosen yet. Find a piece to buy, or add one to your Rack.</p>
        )}
        <button type="button" data-testid="build-again" className={button.secondary} disabled={busy} onClick={rebuild}>
          Match again
        </button>
      </div>
    </div>
  );
}
