import Link from "next/link";

import { cap } from "@/lib/fitlab/board";
import type { Verdict } from "@/lib/fitlab/colour";
import type { BoardPiece, FitSummary } from "@/lib/fitlab/fits";

import { Bed } from "./fit-table";
import { FitsBed } from "./fits-bed";

// The Fits page's body: the filters as links, so they work with no script and
// survive a reload, and the bed. With no fit yet the bed is made and waiting.

export type FitsSearch = { tag?: string; season?: string; archived?: string };

export function FitsFront({ fits, pieces, verdicts, cur }: {
  fits: FitSummary[]; pieces: BoardPiece[]; verdicts: Record<number, Verdict>; cur: FitsSearch;
}) {
  const live = fits.filter((f) => (cur.archived === "1" ? f.archived : !f.archived));
  const tags = [...new Set(live.flatMap((f) => f.occasion))].sort();
  const seasons = ["spring", "summer", "fall", "winter"].filter((s) => live.some((f) => f.season.includes(s)));
  const shown = live.filter((f) => (!cur.tag || f.occasion.includes(cur.tag)) && (!cur.season || f.season.includes(cur.season)));
  const keep = cur.archived === "1" ? "archived=1&" : "";
  const chips: { label: string; href: string; on: boolean }[] = [
    { label: "All", href: `/lookbook/fits?${keep}`.replace(/[?&]$/, ""), on: !cur.tag && !cur.season },
    ...tags.map((t) => ({ label: cap(t), href: `/lookbook/fits?${keep}tag=${encodeURIComponent(t)}`, on: cur.tag === t })),
    ...seasons.map((s) => ({ label: cap(s), href: `/lookbook/fits?${keep}season=${s}`, on: cur.season === s })),
  ];
  const away = fits.some((f) => f.archived);
  return (
    <div className="fits">
      <div className="look-head">
        <h1>Fits</h1>
        <Link href="/lookbook/fits/new" data-testid="fit-new" className="look-go">+ New fit</Link>
      </div>
      {fits.length > 0 && (chips.length > 1 || away) && (
        <nav aria-label="Filters" className="look-chips">
          {chips.map((c) => <Link key={c.label} href={c.href} aria-current={c.on ? "true" : undefined}>{c.label}</Link>)}
          {away && <Link href={cur.archived === "1" ? "/lookbook/fits" : "/lookbook/fits?archived=1"} aria-current={cur.archived === "1" ? "true" : undefined}>Put away</Link>}
        </nav>
      )}
      {shown.length > 0 ? <FitsBed key={`${cur.tag}-${cur.season}-${cur.archived}`} fits={shown} pieces={pieces} verdicts={verdicts} /> : (
        <div className="fits-one">
          <Bed>
            <div className="quilt quilt-surface-2 quilt-empty">
              {live.length === 0 && cur.archived !== "1" ? (
                <Link href="/lookbook/fits/new">Lay out your first fit</Link>
              ) : <p>Nothing here</p>}
            </div>
          </Bed>
        </div>
      )}
    </div>
  );
}
