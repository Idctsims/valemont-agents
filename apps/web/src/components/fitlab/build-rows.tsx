"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { buildFromReference, chooseRow } from "@/app/(app)/lookbook/build/actions";
import { button, chip } from "@/components/ui/button";
import type { BuildView } from "@/lib/fitlab/builds";
import { buildTotal, pinsFor } from "@/lib/fitlab/design";
import { SLOT_LABEL, type Slot } from "@/lib/fitlab/match";

import { FindIt } from "./find-it";
import { PieceImageView, money } from "./piece-image";

// Build this look (Fit Lab 6.5; the redesign, Dec 1): the reference with a
// numbered tape pin on each piece, and per piece "theirs -> yours" with the
// reason. Every edit is saved as it is made (db/100 fit_build_choices), so
// leaving the page (Save to Rack does) loses nothing. Find runs only on a tap.
// The bar keeps the count, the total and Open on the table in reach.

const Pin = ({ n, className = "" }: { n: number; className?: string }) => (
  <span className={`grid size-7 place-items-center rounded-pill bg-tape font-mono text-xs font-semibold text-on-tape ${className}`}>{n}</span>
);

export function BuildRows({ view }: { view: BuildView }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, run] = useTransition();
  const [finding, setFinding] = useState<number | null>(null);
  const pins = pinsFor(view.rows.map((r) => ({ id: r.item.id, box: r.item.box })));
  const chosen = view.rows
    .filter((r) => !r.effective.excluded && r.effective.pieceId !== null)
    .map((r) => r.options.find((p) => p.id === r.effective.pieceId))
    .filter((p): p is NonNullable<typeof p> => !!p);
  const sum = buildTotal(chosen);
  const total = money(sum.total, sum.currency);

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

  const frame = { aspectRatio: `${view.detail.width} / ${view.detail.height}` };
  return (
    <div aria-busy={busy}>
      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
        <figure className="mx-auto w-full max-w-xs lg:sticky lg:top-8 lg:col-span-5 lg:max-w-none">
          <div data-testid="build-reference" className="relative overflow-hidden rounded-inner bg-surface-2" style={frame}>
            {view.detail.imageUrl ? (
              // A signed, private, 10-minute link from our own bucket: next/image can't optimize it.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={view.detail.imageUrl} alt="The reference" className="absolute inset-0 size-full object-cover" />
            ) : <span className="bg-surface-2 absolute inset-0" />}
            {pins.map((p) => (
              <span key={p.id} className="absolute -translate-x-1/2 -translate-y-1/2 rounded-pill ring-4 ring-bg" style={{ left: `${p.left}%`, top: `${p.top}%` }}>
                <Pin n={p.n} />
              </span>
            ))}
          </div>
          <figcaption className="mt-2 font-mono text-xs text-text-muted">
            The reference. <Link href={`/lookbook/inspo/${view.extractionId}`} className="text-accent-ink underline underline-offset-4">Open it</Link>
          </figcaption>
        </figure>

        <ol className="flex flex-col gap-4 lg:col-span-7" data-testid="build-rows">
          {view.rows.map((r, k) => {
            const piece = r.options.find((p) => p.id === r.effective.pieceId) ?? null;
            const crop = { url: view.detail.imageUrl ?? "", crop: r.item.box, width: view.detail.width, height: view.detail.height };
            const label = SLOT_LABEL[r.item.slot as Slot] ?? r.item.slot;
            return (
              <li key={r.item.id} data-testid="build-row" data-excluded={r.effective.excluded} data-piece={r.effective.pieceId ?? ""}
                  className={`grid grid-cols-pin gap-3 rounded-inner border border-border p-4 ${r.effective.excluded ? "opacity-60" : ""}`}>
                <Pin n={k + 1} />
                <div className="min-w-0">
                  <div className="flex items-baseline justify-between gap-2">
                    <h2 className="font-display text-2xl leading-tight text-text">{r.item.category}</h2>
                    <span className="font-mono text-xs text-text-muted">{label}</span>
                  </div>
                  <div className="mt-3 grid grid-cols-pair items-center gap-2">
                    <PieceImageView image={view.detail.imageUrl ? crop : null} alt={`Theirs: the ${r.item.category}`} className="aspect-square rounded-tile bg-surface" />
                    <span aria-hidden className="text-center font-display text-2xl text-text-muted">&rarr;</span>
                    {piece ? (
                      <PieceImageView image={piece.image} alt={`Yours: ${piece.title ?? piece.category}`} className="aspect-square rounded-tile bg-surface" />
                    ) : (
                      <span className="grid aspect-square place-items-center rounded-tile border-2 border-dashed border-border p-2 text-center text-sm text-text-muted">
                        {r.effective.excluded ? "Left out" : "Nothing on your Rack for this"}
                      </span>
                    )}
                  </div>
                  {piece && !r.effective.excluded && (
                    <p data-testid="build-reason" className="mt-3 text-base text-text">
                      <span className="font-semibold">{piece.title ?? piece.category}</span>
                      {piece.status === "want" ? " (a want)" : ""}
                      {r.effective.pieceId === r.model.pieceId && r.model.reason ? ` · ${r.model.reason}` : ""}
                    </p>
                  )}
                  {r.options.length > 1 && (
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
                  <div className="mt-2 flex flex-wrap gap-1">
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
                    <button type="button" data-testid="build-find" aria-expanded={finding === r.item.id}
                            className={`${button.ghost} text-accent-ink`}
                            onClick={() => setFinding(finding === r.item.id ? null : r.item.id)}>
                      {finding === r.item.id ? "Hide the shops" : piece ? "Find a closer one" : "Find one to buy"}
                    </button>
                  </div>
                  {finding === r.item.id && (
                    <div className="mt-3 border-t border-border pt-4">
                      <FindIt item={r.item} box={r.item.box} imageUrl={view.detail.imageUrl} heading="Find one to buy"
                              saveHref={(link) => `/lookbook/rack?add=${encodeURIComponent(link)}&build=${view.id}&item=${r.item.id}`} />
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
      {error && <p role="alert" data-testid="build-error" className="mt-4 text-sm text-danger">{error}</p>}
      {/* Room under the last row for the bar, which is fixed on phones (two lines there). */}
      <div className="h-32 lg:hidden" aria-hidden />

      <div data-testid="build-bar"
           className="fixed inset-x-0 bottom-dock z-30 border-t border-border bg-bg lg:sticky lg:bottom-4 lg:mt-8 lg:rounded-inner lg:border">
        <div className="mx-auto flex max-w-shell flex-col gap-2 px-safe py-3 sm:flex-row sm:items-center sm:justify-between lg:px-5">
          <span className="text-sm text-text">
            <span className="font-semibold">{sum.count === 1 ? "1 piece" : `${sum.count} pieces`}</span>
            <span className="text-text-muted">
              {total ? ` · ${total}` : ""}{sum.toBuy ? ` · ${sum.toBuy === 1 ? "one" : sum.toBuy} you'd buy` : ""}
            </span>
          </span>
          <span className="flex items-center justify-end gap-2">
            <button type="button" data-testid="build-again" className={button.ghost} disabled={busy} onClick={rebuild}>Match again</button>
            {sum.count > 0 ? (
              <Link href={`/lookbook/fits/new?build=${view.id}`} data-testid="build-open-table" className={button.primary}>Open on the table</Link>
            ) : (
              <span className="text-sm text-text-muted">Pick or find a piece first.</span>
            )}
          </span>
        </div>
      </div>
    </div>
  );
}
