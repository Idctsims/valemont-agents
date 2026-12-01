import type { Metadata } from "next";
import Link from "next/link";

import { FitBadge, PieceImageView, money } from "@/components/fitlab/piece-image";
import { RackAddLink } from "@/components/fitlab/rack-add-link";
import { StyleCard } from "@/components/fitlab/style-card";
import { buildReturn } from "@/lib/fitlab/build";
import { buildItem } from "@/lib/fitlab/builds";
import { currentStyleDna, styleReadiness } from "@/lib/fitlab/style";
import { chip } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { requireOwner } from "@/lib/auth";
import { showTests } from "@/lib/fitlab/marker";
import { SLOTS, SLOT_LABEL } from "@/lib/fitlab/match";
import { rackPieces, type PieceCard } from "@/lib/fitlab/rack";

export const metadata: Metadata = { title: "Rack" };

// The Rack (Fit Lab 6.2, db/098): every piece you want or own. Filters are
// links (?slot=, ?status=, ?fit=in, ?shop=), so they work with no script and
// survive a reload. Archived pieces show only under "Archived".

type Search = { slot?: string; status?: string; fit?: string; shop?: string };

/** A finder result's link handed over by Save to Rack (6.4): prefilled, read on tap. */
function addUrl(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 2048) return "";
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : "";
  } catch {
    return "";
  }
}

function href(cur: Search, patch: Partial<Search>): string {
  const next = { ...cur, ...patch };
  const q = new URLSearchParams(Object.entries(next).filter(([, v]) => v) as [string, string][]).toString();
  return q ? `/lookbook/rack?${q}` : "/lookbook/rack";
}

function Card({ p }: { p: PieceCard }) {
  const price = money(p.price, p.currency);
  return (
    <li className="min-w-0">
      <Link href={`/lookbook/rack/${p.id}`} data-testid="rack-piece" className="flex flex-col gap-2">
        <PieceImageView image={p.image} alt={p.title ?? p.category} className="aspect-square rounded-inner" />
        <span className="truncate text-sm text-text">{p.title ?? p.category}</span>
        <span className="flex items-center justify-between gap-2">
          <span className="font-mono text-xs tabular-nums text-text">{price ?? p.domain ?? SLOT_LABEL[p.slot as keyof typeof SLOT_LABEL]}</span>
          <FitBadge fit={p.fit} compact />
        </span>
      </Link>
    </li>
  );
}

export default async function RackPage({ searchParams }: PageProps<"/lookbook/rack">) {
  await requireOwner();
  const sp = (await searchParams) as Search;
  const cur: Search = { slot: sp.slot, status: sp.status, fit: sp.fit, shop: sp.shop };
  const tests = await showTests();
  const ret = buildReturn((sp as { build?: string }).build, (sp as { item?: string }).item);
  const [all, forBuild, dna, ready] = await Promise.all([
    rackPieces(tests), ret ? buildItem(ret.build, ret.item, tests) : Promise.resolve(null), currentStyleDna(tests), styleReadiness(tests),
  ]);
  const status = cur.status ?? "active";
  const shops = [...new Set(all.map((p) => p.domain).filter((d): d is string => !!d))].sort();
  const shown = all.filter((p) =>
    (status === "active" ? p.status !== "archived" : p.status === status)
    && (!cur.slot || p.slot === cur.slot)
    && (cur.fit !== "in" || p.fit === "in")
    && (!cur.shop || p.domain === cur.shop));

  return (
    <>
      <PageHeader
        label="Lookbook"
        title="Rack"
        summary="Everything you want or own. Add a link here, or save an item from a screenshot in Inspo."
      />
      {!forBuild && <StyleCard dna={dna} ready={ready} compact />}
      <RackAddLink initialUrl={addUrl((sp as { add?: string }).add)} forBuild={forBuild} />
      <nav aria-label="Filters" className="mb-6 flex flex-col gap-3">
        <div className="scroll-row -mx-1 flex gap-2 overflow-x-auto px-1">
          <Link href={href(cur, { slot: undefined })} className={chip(!cur.slot)}>All</Link>
          {SLOTS.map((s) => (
            <Link key={s} href={href(cur, { slot: s })} className={chip(cur.slot === s)}>{SLOT_LABEL[s]}</Link>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {([["active", "Want and own"], ["want", "Want"], ["owned", "Own"], ["archived", "Archived"]] as const).map(([v, l]) => (
            <Link key={v} href={href(cur, { status: v === "active" ? undefined : v })} className={chip(status === v)}>{l}</Link>
          ))}
          <Link href={href(cur, { fit: cur.fit === "in" ? undefined : "in" })} data-testid="rack-fit-filter" className={chip(cur.fit === "in")}>
            In my size
          </Link>
        </div>
        {shops.length > 1 && (
          <div className="scroll-row -mx-1 flex gap-2 overflow-x-auto px-1">
            <Link href={href(cur, { shop: undefined })} className={chip(!cur.shop)}>Every shop</Link>
            {shops.map((d) => <Link key={d} href={href(cur, { shop: d })} className={chip(cur.shop === d)}>{d.replace(/^www\./, "")}</Link>)}
          </div>
        )}
      </nav>
      {shown.length === 0 ? (
        <p className="text-sm text-text-muted">
          {all.length === 0 ? "Nothing on your Rack yet. Add a link above, or save an item from a screenshot in Inspo." : "Nothing matches these filters."}
        </p>
      ) : (
        <ul data-testid="rack-grid" className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-5">
          {shown.map((p) => <Card key={p.id} p={p} />)}
        </ul>
      )}
    </>
  );
}
