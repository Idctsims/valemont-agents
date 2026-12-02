"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { checkSize, findItem, type FindResult } from "@/app/(app)/lookbook/inspo/find-actions";
import { prepareUploads } from "@/app/(app)/lookbook/inspo/actions";
import { button } from "@/components/ui/button";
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
  const saveLabel = sized ? "Save to Rack" : "Save to Spaces & Gear";
  const [fit, setFit] = useState<{ fit: Fit; size: string | null; blocked: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, run] = useTransition();
  return (
    <li data-testid="find-result" className="flex gap-3 border-b border-border py-3">
      {hit.thumbnail ? (
        // A shop's own thumbnail through SerpApi or Google's image host (CSP img-src).
        // eslint-disable-next-line @next/next/no-img-element
        <img src={hit.thumbnail} alt="" className="size-16 shrink-0 rounded-inner bg-surface-2 object-cover" />
      ) : <span className="imagery-sample size-16 shrink-0 rounded-inner" />}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <a href={hit.link} target="_blank" rel="noopener noreferrer" className="line-clamp-2 text-sm text-text underline decoration-border">
          {hit.title}
        </a>
        <span className="font-mono text-xs tabular-nums text-text-muted">{[hit.priceText, hit.source].filter(Boolean).join("  ")}</span>
        <span className="flex flex-wrap items-center gap-2">
          {!sized ? null : fit ? (
            fit.blocked ? <span className="text-xs text-text-muted">The shop blocked the size check</span> : <FitBadge fit={fit.fit} size={fit.size} />
          ) : (
            <button type="button" data-testid="find-check-size" className={button.ghost} disabled={busy}
                    onClick={() => run(async () => {
                      const res = await checkSize({ url: hit.link, slot });
                      if (res.ok) setFit({ fit: res.fit, size: res.size, blocked: res.blocked });
                      else setError(res.error);
                    })}>
              {busy ? "Checking" : "Check my size"}
            </button>
          )}
          <Link href={saveHref ? saveHref(hit.link) : `/lookbook/rack?add=${encodeURIComponent(hit.link)}`} data-testid="find-save" className={button.ghost}>{saveLabel}</Link>
        </span>
        {error && <span role="alert" className="text-xs text-danger">{error}</span>}
      </div>
    </li>
  );
}

export function FindIt({ item, box, imageUrl, saveHref, heading = "Find it" }: {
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
    <section aria-labelledby={`find-${item.id}`} data-testid="find-it" className="flex flex-col gap-3" aria-busy={busy}>
      <h3 id={`find-${item.id}`} className="font-display text-2xl text-text">{heading}</h3>
      <div className="flex flex-wrap gap-2">
        <button type="button" data-testid="find-exact" className={lane === "exact" ? button.primary : button.secondary} disabled={busy} onClick={() => find("exact")}>
          This exact item
        </button>
        <button type="button" data-testid="find-similar" className={lane === "similar" ? button.primary : button.secondary} disabled={busy} onClick={() => find("similar")}>
          Similar ones
        </button>
      </div>
      {busy && <p className="text-sm text-text-muted">Searching. This takes a few seconds.</p>}
      {error && <p role="alert" data-testid="find-error" className="text-sm text-danger">{error}</p>}
      {res && (
        <>
          <p data-testid="find-meta" className="font-mono text-xs text-text-muted">
            {res.results.length} results{res.query ? ` for "${res.query}"` : ""}.{" "}
            {res.cached ? "Saved from an earlier search, so free." : res.left !== null ? `${res.left} searches left this month.` : ""}
          </p>
          {res.results.length === 0 ? (
            <p className="text-sm text-text-muted">Nothing found. Try the other lane, or adjust the box.</p>
          ) : (
            <ul className="border-t border-border">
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
