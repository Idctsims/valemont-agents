"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { checkSize, findItem, type FindResult } from "@/app/(app)/lookbook/inspo/find-actions";
import { prepareUploads } from "@/app/(app)/lookbook/inspo/actions";
import type { ExtractionItem } from "@/lib/fitlab/data";
import type { Hit, Lane } from "@/lib/fitlab/finder";
import type { Fit } from "@/lib/fitlab/match";
import { JPEG_QUALITY } from "@/lib/fitlab/upload";
import { createClient } from "@/lib/supabase/client";

import { FitBadge } from "./piece-image";

// The finder on an Inspo item (Fit Lab 6.4). Two lanes: the exact item
// (Google Lens on the item's crop) and similar ones (Google Shopping on its
// colour, brand guess and kind). Each result opens the shop, checks your size,
// or goes to the Rack. Nothing here buys anything.

async function cropToUpload(imageUrl: string, box: number[]): Promise<string | null> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.crossOrigin = "anonymous";
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("load"));
      i.src = imageUrl;
    });
    const sx = (box[0] / 1000) * img.naturalWidth;
    const sy = (box[1] / 1000) * img.naturalHeight;
    const sw = ((box[2] - box[0]) / 1000) * img.naturalWidth;
    const sh = ((box[3] - box[1]) / 1000) * img.naturalHeight;
    if (sw < 8 || sh < 8) return null;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(sw);
    canvas.height = Math.round(sh);
    canvas.getContext("2d")?.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", JPEG_QUALITY));
    if (!blob) return null;
    const prep = await prepareUploads({ count: 1 });
    if (!prep.ok) return null;
    const up = await createClient().storage.from("fitlab").upload(prep.paths[0], blob, { contentType: "image/jpeg", upsert: false });
    return up.error ? null : prep.paths[0];
  } catch {
    return null;
  }
}

function Result({ hit, slot, saveHref, sized = true }: { hit: Hit; slot: string | null; saveHref?: (link: string) => string; sized?: boolean }) {
  // A non-clothing item's result goes to Spaces & Gear, not the Rack.
  const saveLabel = sized ? "Save to closet" : "Save it";
  const [fit, setFit] = useState<{ fit: Fit; size: string | null; blocked: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, run] = useTransition();
  return (
    <li data-testid="find-result" className="found">
      {hit.thumbnail ? (
        // A shop's own thumbnail through SerpApi or Google's image host (CSP img-src).
        // eslint-disable-next-line @next/next/no-img-element
        <img src={hit.thumbnail} alt="" />
      ) : <span className="found-none" />}
      <div>
        <a href={hit.link} target="_blank" rel="noopener noreferrer">
          {hit.title}
        </a>
        <span className="found-price">{hit.priceText && <b>{hit.priceText}</b>} {hit.source}</span>
        <span className="found-acts">
          {!sized ? null : fit ? (
            fit.blocked ? <span className="text-xs text-text-muted">The shop blocked the size check</span> : <FitBadge fit={fit.fit} size={fit.size} />
          ) : (
            <button type="button" data-testid="find-check-size" disabled={busy}
                    onClick={() => run(async () => {
                      const res = await checkSize({ url: hit.link, slot });
                      if (res.ok) setFit({ fit: res.fit, size: res.size, blocked: res.blocked });
                      else setError(res.error);
                    })}>
              {busy ? "Checking" : "Check my size"}
            </button>
          )}
          <Link href={saveHref ? saveHref(hit.link) : `/lookbook/rack?add=${encodeURIComponent(hit.link)}`} data-testid="find-save">{saveLabel}</Link>
        </span>
        {error && <span role="alert" className="text-xs text-danger">{error}</span>}
      </div>
    </li>
  );
}

export function FindIt({ item, box, imageUrl, saveHref, heading = "Find it in shops" }: {
  item: ExtractionItem; box: number[]; imageUrl: string | null;
  /** 6.5: where Save to Rack goes (the Build page carries its build and row). */
  saveHref?: (link: string) => string;
  heading?: string;
}) {
  const [lane, setLane] = useState<Lane | null>(null);
  const [res, setRes] = useState<FindResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, run] = useTransition();

  function find(next: Lane) {
    setLane(next);
    run(async () => {
      setError(null);
      setRes(null);
      const cropPath = next === "exact" && imageUrl ? await cropToUpload(imageUrl, box) : null;
      const out = await findItem({ itemId: item.id, lane: next, box, cropPath });
      if (out.ok) setRes(out);
      else setError(out.error);
    });
  }

  return (
    <section aria-labelledby={`find-${item.id}`} data-testid="find-it" className="look-find" aria-busy={busy}>
      <h3 id={`find-${item.id}`}>{heading}</h3>
      <div className="look-acts">
        <button type="button" data-testid="find-exact" aria-pressed={lane === "exact"} className="look-soft" disabled={busy} onClick={() => find("exact")}>
          This exact one
        </button>
        <button type="button" data-testid="find-similar" aria-pressed={lane === "similar"} className="look-soft" disabled={busy} onClick={() => find("similar")}>
          Similar ones
        </button>
      </div>
      {busy && <p className="text-sm text-text-muted">Searching. This takes a few seconds.</p>}
      {error && <p role="alert" data-testid="find-error" className="text-sm text-danger">{error}</p>}
      {res && (
        <>
          <p data-testid="find-meta" className="text-sm text-text-muted">
            {res.results.length === 1 ? "1 match" : `${res.results.length} matches`}{res.query ? ` for "${res.query}"` : ""}.{" "}
            {res.cached ? "Kept from an earlier search, so it was free." : res.left !== null ? `${res.left} searches left this month.` : ""}
          </p>
          {res.results.length === 0 ? (
            <p className="text-sm text-text-muted">Nothing found. Try the other button, or fix the box.</p>
          ) : (
            <ul>
              {res.results.map((h, i) => (
                <Result key={`${h.link}-${i}`} hit={h} slot={item.slot} saveHref={saveHref}
                        sized={["clothing", "footwear", "accessory"].includes(item.kind)} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
