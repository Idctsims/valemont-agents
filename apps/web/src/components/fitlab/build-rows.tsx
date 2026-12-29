"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { buildFromReference, chooseRow } from "@/app/(app)/lookbook/build/actions";
import type { BuildView } from "@/lib/fitlab/builds";
import { buildTotal, pinsFor } from "@/lib/fitlab/design";

import { FindIt } from "./find-it";
import { PieceImageView, money } from "./piece-image";

// Build this look (Fit Lab 6.5; the redesign, Dec 1): the reference with a
// numbered dot on each piece, and per piece "theirs -> yours" with the
// reason. Every edit is saved as it is made (db/100 fit_build_choices), so
// leaving the page (Save to Rack does) loses nothing. Find runs only on a tap.
// The bar keeps the count, the total and laying it on the bed in reach.

export function BuildRows({ view, summary }: { view: BuildView; summary: string }) {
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

  return (
    <div aria-busy={busy}>
      <div className="looked">
        <div data-testid="build-reference" className="looked-photo" style={{ "--ar": view.detail.width / view.detail.height } as React.CSSProperties}>
          {view.detail.imageUrl ? (
            // A signed, private, 10-minute link from our own bucket: next/image can't optimize it.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={view.detail.imageUrl} alt="The look you're building" />
          ) : <p>This photo wasn&apos;t kept.</p>}
          {pins.map((p) => <span key={p.id} className="look-dot" style={{ left: `${p.left}%`, top: `${p.top}%` }}>{p.n}</span>)}
        </div>

        <div className="min-w-0">
        <h1>Your version</h1>
        <p className="mt-2 text-text-muted">{summary}</p>
        <ol className="mt-5 grid gap-3" data-testid="build-rows">
          {view.rows.map((r, k) => {
            const piece = r.options.find((p) => p.id === r.effective.pieceId) ?? null;
            const crop = { url: view.detail.imageUrl ?? "", crop: r.item.box, width: view.detail.width, height: view.detail.height };
            return (
              <li key={r.item.id} data-testid="build-row" data-excluded={r.effective.excluded} data-piece={r.effective.pieceId ?? ""}
                  className="pair-row">
                <span className="look-dot">{k + 1}</span>
                <div className="min-w-0">
                  <h2>{r.item.category.charAt(0).toUpperCase() + r.item.category.slice(1)}</h2>
                  <div className="pair">
                    <figure>
                      <PieceImageView image={view.detail.imageUrl ? crop : null} alt={`Theirs: the ${r.item.category}`} className="pair-art" />
                      <figcaption>Theirs</figcaption>
                    </figure>
                    <figure>
                      {piece && !r.effective.excluded ? (
                        <PieceImageView image={piece.image} alt={`Yours: ${piece.title ?? piece.category}`} className="pair-art" />
                      ) : (
                        <span className="pair-art pair-none">{r.effective.excluded ? "Left out" : "Nothing like it in your closet"}</span>
                      )}
                      <figcaption>{piece?.status === "want" ? "On your list" : "Yours"}</figcaption>
                    </figure>
                  </div>
                  {piece && !r.effective.excluded && (
                    <p data-testid="build-reason" className="mt-3 text-base text-text">
                      <span className="font-semibold">{piece.title ?? piece.category}.</span>
                      {r.effective.pieceId === r.model.pieceId && r.model.reason ? ` ${r.model.reason}` : ""}
                    </p>
                  )}
                  {r.options.length > 1 && (
                    <div className="look-chips pair-picks" role="group" aria-label={`Your pieces for the ${r.item.category}`}>
                      {r.options.map((p) => (
                        <button key={p.id} type="button" data-testid="build-option" aria-pressed={p.id === r.effective.pieceId && !r.effective.excluded}
                                disabled={busy}
                                onClick={() => choose(r.item.id, p.id, false)}>
                          {p.title ?? p.category}{p.color ? `, ${p.color}` : ""}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="found-acts mt-1">
                    {r.effective.excluded ? (
                      (r.model.pieceId ?? r.options[0]?.id) !== undefined && (
                        <button type="button" data-testid="build-include" disabled={busy}
                                onClick={() => choose(r.item.id, (r.model.pieceId ?? r.options[0].id), false)}>
                          Put it back
                        </button>
                      )
                    ) : r.effective.pieceId !== null && (
                      <button type="button" data-testid="build-exclude" disabled={busy}
                              onClick={() => choose(r.item.id, null, true)}>
                        Leave it out
                      </button>
                    )}
                    <button type="button" data-testid="build-find" aria-expanded={finding === r.item.id}
                            onClick={() => setFinding(finding === r.item.id ? null : r.item.id)}>
                      {finding === r.item.id ? "Hide the shops" : piece ? "Find a closer one" : "Find one to buy"}
                    </button>
                  </div>
                  {finding === r.item.id && (
                    <div className="mt-2">
                      <FindIt item={r.item} box={r.item.box} imageUrl={view.detail.imageUrl}
                              saveHref={(link) => `/lookbook/rack?add=${encodeURIComponent(link)}&build=${view.id}&item=${r.item.id}`} />
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
        </div>
      </div>
      {error && <p role="alert" data-testid="build-error" className="mt-4 text-sm text-danger">{error}</p>}
      {/* Room under the last row for the bar, which is fixed on phones . */}
      <div className="h-24 lg:hidden" aria-hidden />

      <div data-testid="build-bar" className="build-bar bottom-dock lg:bottom-4">
        <p>
          <b>{sum.count === 1 ? "1 piece" : `${sum.count} pieces`}{total ? `, ${total}` : ""}</b>
          {sum.toBuy ? <span>{sum.toBuy === 1 ? "One" : sum.toBuy} to buy</span> : null}
        </p>
        <button type="button" data-testid="build-again" className="look-soft" disabled={busy} onClick={rebuild}>Match again</button>
        {sum.count > 0 && <Link href={`/lookbook/fits/new?build=${view.id}`} data-testid="build-open-table" className="look-go">Lay it out</Link>}
      </div>
    </div>
  );
}
