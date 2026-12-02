import type { Metadata } from "next";
import Link from "next/link";

import { LookbookHeader } from "@/components/fitlab/lookbook-header";
import { PieceImageView, money } from "@/components/fitlab/piece-image";
import { ThingAddLink } from "@/components/fitlab/thing-add-link";
import { button, chip } from "@/components/ui/button";
import { requireOwner } from "@/lib/auth";
import { showTests } from "@/lib/fitlab/marker";
import { shopName } from "@/lib/fitlab/shop";
import { thingCards, type ThingCard } from "@/lib/fitlab/things";
import { SHELF_LABEL, SHELVES, thingReturn } from "@/lib/fitlab/things-kinds";

export const metadata: Metadata = { title: "Spaces & Gear" };

// Spaces & Gear (db/101; docs/fitlab_things.md): the non-clothing things kept
// from Inspo, on two shelves. Filters are links (?shelf=, ?status=), so they
// work with no script and survive a reload. A Find result's Save arrives as
// ?add=<link>&kind=<kind>; the header's Add a link as ?adding=1.

type Search = { shelf?: string; status?: string; add?: string; kind?: string; adding?: string };

function addUrl(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 2048) return "";
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : "";
  } catch {
    return "";
  }
}

function href(cur: { shelf?: string; status?: string }, patch: Partial<{ shelf?: string; status?: string }>): string {
  const q = new URLSearchParams(Object.entries({ ...cur, ...patch }).filter(([, v]) => v) as [string, string][]).toString();
  return q ? `/lookbook/things?${q}` : "/lookbook/things";
}

function Card({ t }: { t: ThingCard }) {
  const price = money(t.price, t.currency);
  return (
    <li className="min-w-0">
      <Link href={`/lookbook/things/${t.id}`} data-testid="thing-card" className="group flex flex-col gap-1.5">
        <span className="relative block">
          <PieceImageView image={t.image} alt={t.title ?? t.category} className="aspect-square rounded-tile bg-surface" />
          <span className="absolute left-2 top-2 rounded-tag bg-bg px-1.5 py-0.5 font-mono text-xs text-text-muted">
            {t.status === "owned" ? "Own" : t.status === "want" ? "Want" : "Archived"}
          </span>
        </span>
        <span className="mt-1 line-clamp-2 font-display text-xl leading-tight text-text group-hover:underline">{t.title ?? t.category}</span>
        {t.brand && <span className="truncate text-sm text-text-muted">{t.brand}</span>}
        <span className="flex items-center justify-between gap-2">
          <span className="font-mono text-xs tabular-nums text-text">{price ?? shopName(t.domain) ?? t.category}</span>
          <span className="font-mono text-xs text-text-muted">{SHELF_LABEL[t.shelf]}</span>
        </span>
      </Link>
    </li>
  );
}

export default async function ThingsPage({ searchParams }: PageProps<"/lookbook/things">) {
  await requireOwner();
  const sp = (await searchParams) as Search;
  const cur = { shelf: sp.shelf, status: sp.status };
  const ret = thingReturn(sp.kind);
  const all = await thingCards(await showTests());
  const status = cur.status ?? "active";
  const active = all.filter((t) => t.status !== "archived");
  const shown = all.filter((t) => (status === "active" ? t.status !== "archived" : t.status === status) && (!cur.shelf || t.shelf === cur.shelf));
  const count = (s: string) => active.filter((t) => t.shelf === s).length;
  return (
    <>
      <LookbookHeader title="Spaces & Gear"
                      summary={active.length === 0
                        ? "The things you'd buy that aren't clothes: furniture and lighting in Spaces, electronics and the rest in Gear."
                        : `${count("spaces")} in Spaces, ${count("gear")} in Gear. Save them from a screenshot in Inspo, or add a link.`}>
        <Link href="/lookbook/things?adding=1#link-form" data-testid="things-add-open" className={button.primary}>Add a link</Link>
        <Link href="/lookbook/inspo?from=things#upload-screenshots" data-testid="things-add-screenshot" className={button.secondary}>Add a screenshot</Link>
      </LookbookHeader>
      <ThingAddLink initialUrl={addUrl(sp.add)} kind={ret?.kind ?? "other"} open={sp.adding === "1"} />
      <nav aria-label="Filters" className="mb-6 flex flex-wrap gap-2">
        <Link href={href(cur, { shelf: undefined })} className={chip(!cur.shelf)}>Both</Link>
        {SHELVES.map((s) => <Link key={s} href={href(cur, { shelf: s })} data-testid={`things-filter-${s}`} className={chip(cur.shelf === s)}>{SHELF_LABEL[s]}</Link>)}
        {([["active", "Want and own"], ["want", "Want"], ["owned", "Own"], ["archived", "Archived"]] as const).map(([v, l]) => (
          <Link key={v} href={href(cur, { status: v === "active" ? undefined : v })} className={chip(status === v)}>{l}</Link>
        ))}
      </nav>
      {shown.length === 0 ? (
        <p className="text-sm text-text-muted">
          {all.length === 0 ? "Nothing here yet. On an Inspo image, tap a lamp, a chair or a speaker and save it here." : "Nothing matches these filters."}
        </p>
      ) : (
        <ul data-testid="things-grid" className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-5">
          {shown.map((t) => <Card key={t.id} t={t} />)}
        </ul>
      )}
    </>
  );
}
