import type { Metadata } from "next";
import Link from "next/link";

import { FitBadge, PieceImageView, money } from "@/components/fitlab/piece-image";
import { RackAddLink } from "@/components/fitlab/rack-add-link";
import { LookbookHeader } from "@/components/fitlab/lookbook-header";
import { StyleStrip } from "@/components/fitlab/style-strip";
import { buildReturn } from "@/lib/fitlab/build";
import { buildItem } from "@/lib/fitlab/builds";
import { currentStyleDna, styleReadiness } from "@/lib/fitlab/style";
import { ShopMenu } from "@/components/fitlab/shop-menu";
import { button } from "@/components/ui/button";
import { shopName } from "@/lib/fitlab/shop";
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

/** A piece on the rail (the redesign): its picture on the card ground, want or own, the name in the
 *  display face, the brand, the price and the tape-measure size tag. */
function Card({ p }: { p: PieceCard }) {
  const price = money(p.price, p.currency);
  return (
    <li className="min-w-0">
      <Link href={`/lookbook/rack/${p.id}`} data-testid="rack-piece" className="group flex flex-col gap-1.5">
        <span className="relative block">
          <PieceImageView image={p.image} alt={p.title ?? p.category} className="aspect-square rounded-tile bg-surface" />
          <span className={`absolute left-2 top-2 rounded-pill px-2 py-0.5 text-xs font-medium ${
            p.status === "owned" ? "bg-accent text-on-accent" : "border border-border bg-bg text-text-muted"}`}>
            {p.status === "owned" ? "Own" : p.status === "want" ? "Want" : "Archived"}
          </span>
        </span>
        <span className="mt-1 line-clamp-2 font-display text-xl leading-tight text-text group-hover:underline">{p.title ?? p.category}</span>
        {p.brand && <span className="truncate text-sm text-text-muted">{p.brand}</span>}
        <span className="flex items-center justify-between gap-2">
          <span className="font-mono text-xs tabular-nums text-text">{price ?? shopName(p.domain) ?? SLOT_LABEL[p.slot as keyof typeof SLOT_LABEL]}</span>
          <FitBadge fit={p.fit} size={p.fitSize} compact />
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
  const active = all.filter((p) => p.status !== "archived");
  // Shops by name ("dxl", not "dxl.com"), each with its pieces on the Rack.
  const shopCount = new Map<string, number>();
  for (const p of active) { const s = shopName(p.domain); if (s) shopCount.set(s, (shopCount.get(s) ?? 0) + 1); }
  const shops = [...shopCount].sort(([a], [b]) => a.localeCompare(b));
  const inSize = active.filter((p) => p.fit === "in").length;
  const summary = active.length === 0
    ? "Everything you want or own. Add a link, or save an item from a screenshot in Inspo."
    : `${active.length === 1 ? "1 piece" : `${active.length} pieces`}, ${inSize} in your size. Add a link, or save one from a screenshot.`;
  // Every filter but the slot, so each slot's count says what tapping it would show.
  const forSlots = all.filter((p) =>
    (status === "active" ? p.status !== "archived" : p.status === status)
    && (cur.fit !== "in" || p.fit === "in")
    && (!cur.shop || shopName(p.domain) === cur.shop || p.domain === cur.shop));
  const bySlot = new Map<string, number>();
  for (const p of forSlots) bySlot.set(p.slot, (bySlot.get(p.slot) ?? 0) + 1);
  const shown = forSlots.filter((p) => !cur.slot || p.slot === cur.slot);

  return (
    <>
      <LookbookHeader title="Rack" summary={summary}>
        {!forBuild && <Link href="/lookbook/rack?adding=1#link-form" data-testid="rack-add-open" className={button.primary}>Add a link</Link>}
        {!forBuild && <Link href="/lookbook/inspo?from=rack#upload-screenshots" data-testid="rack-add-screenshot" className={button.secondary}>Add a screenshot</Link>}
      </LookbookHeader>
      {!forBuild && <StyleStrip dna={dna} ready={ready} />}
      <RackAddLink initialUrl={addUrl((sp as { add?: string }).add)} forBuild={forBuild} open={(sp as { adding?: string }).adding === "1"} />
      <nav aria-label="Filters" className="mb-7 flex flex-col gap-3">
        {/* The slot rail: one bar, the open slot a raised tile, each with its count. */}
        <div className="scroll-row -mx-1 overflow-x-auto px-1">
          <div data-testid="rack-slots" className="flex min-w-max gap-0.5 rounded-inner border border-border bg-surface-2 p-1 lg:min-w-0">
            {[undefined, ...SLOTS].map((s) => {
              const on = cur.slot === s;
              const n = s ? bySlot.get(s) ?? 0 : forSlots.length;
              return (
                <Link key={s ?? "all"} href={href(cur, { slot: s })} aria-current={on ? "true" : undefined}
                      className={`tap flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-tile border px-3.5 text-sm transition-colors ${
                        on ? "border-border bg-bg text-text" : "border-transparent text-text-muted hover:text-text"}`}>
                  {s ? SLOT_LABEL[s] : "All"}
                  <span className={`font-mono text-xs tabular-nums ${on ? "text-accent-ink" : n === 0 ? "text-text-muted/60" : "text-text-muted"}`}>{n}</span>
                </Link>
              );
            })}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-pill border border-border p-0.5">
            {([["active", "All"], ["want", "Want"], ["owned", "Own"], ["archived", "Archived"]] as const).map(([v, l]) => (
              <Link key={v} href={href(cur, { status: v === "active" ? undefined : v })} aria-current={status === v ? "true" : undefined}
                    className={`tap inline-flex items-center rounded-pill px-3.5 text-sm transition-colors ${
                      status === v ? "bg-accent text-on-accent" : "text-text-muted hover:text-text"}`}>{l}</Link>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Link href={href(cur, { fit: cur.fit === "in" ? undefined : "in" })} data-testid="rack-fit-filter" aria-pressed={cur.fit === "in"}
                  className={`tap inline-flex items-center gap-2 rounded-pill border px-4 text-sm transition-colors ${
                    cur.fit === "in" ? "border-tape bg-tape text-on-tape" : "border-border bg-bg text-text-muted hover:text-text"}`}>
              <span aria-hidden className={`h-3 w-1 rounded-tag ${cur.fit === "in" ? "bg-on-tape" : "bg-tape"}`} />
              In my size
            </Link>
            {shops.length > 1 && (
              <ShopMenu current={cur.shop ?? null} every={href(cur, { shop: undefined })}
                        options={shops.map(([name, n]) => ({ name, count: n, href: href(cur, { shop: name }) }))} />
            )}
          </div>
        </div>
      </nav>
      {shown.length === 0 ? (
        <p className="text-sm text-text-muted">
          {all.length === 0 ? "Nothing on your Rack yet. Add a link above, or save an item from a screenshot in Inspo." : "Nothing matches these filters."}
        </p>
      ) : (
        <ul data-testid="rack-grid" className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-5">
          {shown.map((p) => <Card key={p.id} p={p} />)}
        </ul>
      )}
    </>
  );
}
