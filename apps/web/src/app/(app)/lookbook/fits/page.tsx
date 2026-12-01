import type { Metadata } from "next";
import Link from "next/link";

import { FitTable } from "@/components/fitlab/fit-table";
import { money } from "@/components/fitlab/piece-image";
import { button, chip } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { requireOwner } from "@/lib/auth";
import { SEASONS } from "@/lib/fitlab/board";
import { fitList } from "@/lib/fitlab/fits";
import { showTests } from "@/lib/fitlab/marker";

export const metadata: Metadata = { title: "Fits" };

// The Fits gallery (Fit Lab 6.3, db/099): every saved fit as its latest
// table. Filters are links (?tag=, ?season=, ?archived=1).

type Search = { tag?: string; season?: string; archived?: string };

function href(cur: Search, patch: Partial<Search>): string {
  const q = new URLSearchParams(Object.entries({ ...cur, ...patch }).filter(([, v]) => v) as [string, string][]).toString();
  return q ? `/lookbook/fits?${q}` : "/lookbook/fits";
}

export default async function FitsPage({ searchParams }: PageProps<"/lookbook/fits">) {
  await requireOwner();
  const sp = (await searchParams) as Search;
  const cur: Search = { tag: sp.tag, season: sp.season, archived: sp.archived };
  const { fits, pieces } = await fitList(await showTests());
  const tags = [...new Set(fits.flatMap((f) => f.occasion))].sort();
  const shown = fits.filter((f) => (cur.archived === "1" ? f.archived : !f.archived)
    && (!cur.tag || f.occasion.includes(cur.tag))
    && (!cur.season || f.season.includes(cur.season)));

  return (
    <>
      <PageHeader label="Lookbook" title="Fits" summary="Outfits laid out from your Rack. Every save keeps the last version.">
        <div className="mt-6">
          <Link href="/lookbook/fits/new" data-testid="fit-new" className={button.primary}>New fit</Link>
        </div>
      </PageHeader>
      {fits.length > 0 && (
        <nav aria-label="Filters" className="mb-6 flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            <Link href={href(cur, { season: undefined })} className={chip(!cur.season)}>Every season</Link>
            {SEASONS.filter((s) => s !== "any").map((s) => (
              <Link key={s} href={href(cur, { season: s })} className={chip(cur.season === s)}>{s[0].toUpperCase() + s.slice(1)}</Link>
            ))}
            <Link href={href(cur, { archived: cur.archived === "1" ? undefined : "1" })} className={chip(cur.archived === "1")}>Archived</Link>
          </div>
          {tags.length > 0 && (
            <div className="scroll-row -mx-1 flex gap-2 overflow-x-auto px-1">
              <Link href={href(cur, { tag: undefined })} className={chip(!cur.tag)}>Any occasion</Link>
              {tags.map((t) => <Link key={t} href={href(cur, { tag: t })} className={chip(cur.tag === t)}>{t}</Link>)}
            </div>
          )}
        </nav>
      )}
      {shown.length === 0 ? (
        <p className="text-sm text-text-muted">
          {fits.length === 0 ? "No fits yet. Start one, and lay out pieces from your Rack." : "Nothing matches these filters."}
        </p>
      ) : (
        <ul data-testid="fits-grid" className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4">
          {shown.map((f) => (
            <li key={f.id} className="min-w-0">
              <Link href={`/lookbook/fits/${f.id}`} data-testid="fit-card" className="flex flex-col gap-2">
                <FitTable layout={f.latest.layout} pieces={pieces} background={f.latest.background} />
                <span className="truncate text-sm text-text">{f.name}</span>
                <span className="truncate font-mono text-xs tabular-nums text-text-muted">
                  {[money(f.latest.total, f.latest.currency), f.occasion.join(", ")].filter(Boolean).join("  ") || `Version ${f.latest.version}`}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
