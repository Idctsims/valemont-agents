import { Plus } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";

import type { ThingCard } from "@/lib/fitlab/things";
import { SHELF_LABEL, SHELVES, type ThingKind } from "@/lib/fitlab/things-kinds";

import { PieceCut } from "./piece-cut";
import { money } from "./piece-image";
import { ThingAddLink } from "./thing-add-link";

// Spaces and gear as a catalog (db/101; the approved mock, owner, Dec 29):
// each thing on its own soft-colored tile, its name and price on it, the
// newest one big. Filters are links, so they survive a reload.

export type CatalogSearch = { shelf?: string; status?: string };

function href(cur: CatalogSearch, patch: CatalogSearch): string {
  const q = new URLSearchParams(Object.entries({ ...cur, ...patch }).filter(([, v]) => v) as [string, string][]).toString();
  return q ? `/lookbook/things?${q}` : "/lookbook/things";
}

/** What a tile's picture reads: a thing is drawn the way a piece is. */
export const asPiece = (t: ThingCard) => ({ ...t, slot: "", cutoutUrl: null });

export function ThingTile({ thing: t, size = "" }: { thing: ThingCard; size?: "" | "big" | "wide" }) {
  const price = money(t.price, t.currency);
  return (
    <Link href={`/lookbook/things/${t.id}`} data-testid="thing-card" data-kind={t.kind} data-size={size} className="cat-tile">
      <PieceCut piece={asPiece(t)} />
      <span className="cat-name">
        <b>{t.title ?? t.category}</b>
        {(t.status === "owned" || price) && <small>{t.status === "owned" ? "Yours" : price}</small>}
      </span>
    </Link>
  );
}

function Seg({ label, items }: { label: string; items: { key: string; label: string; href: string; on: boolean; testid?: string }[] }) {
  return (
    <nav aria-label={label} className="cat-seg">
      {items.map((i) => <Link key={i.key} href={i.href} data-testid={i.testid} aria-current={i.on ? "true" : undefined}>{i.label}</Link>)}
    </nav>
  );
}

export function Catalog({ all, cur, adding, addUrl, kind }: { all: ThingCard[]; cur: CatalogSearch; adding: boolean; addUrl: string; kind: ThingKind }) {
  const status = cur.status ?? "active";
  const away = all.filter((t) => t.status === "archived").length;
  const kept = all.length - away;
  const shown = all.filter((t) => (status === "active" ? t.status !== "archived" : t.status === status) && (!cur.shelf || t.shelf === cur.shelf));
  return (
    <div className="catalog">
      <header className="look-head">
        <h1>Spaces and gear</h1>
        <Link href="/lookbook/things?adding=1#link-form" data-testid="things-add-open" className="cat-go"><Plus aria-hidden size={18} weight="bold" />Add</Link>
      </header>
      <ThingAddLink initialUrl={addUrl} kind={kind} open={adding} />
      {all.length === 0 ? (
        <section className="cat-empty">
          <h2>The lamp, the chair, the speaker.</h2>
          <p>Everything you want that isn&apos;t clothes goes here. Paste a link from any shop, or use a photo and tap the thing you want.</p>
          <div className="look-acts">
            <Link href="/lookbook/things?adding=1#link-form" className="cat-go">Paste a link</Link>
            <Link href="/lookbook/inspo?from=things#upload-screenshots" className="cat-soft">Use a photo</Link>
          </div>
        </section>
      ) : (
        <>
          <div className="cat-bar">
            <Seg label="Where it goes" items={[
              { key: "all", label: "All", href: href(cur, { shelf: undefined }), on: !cur.shelf },
              ...SHELVES.map((s) => ({ key: s, label: SHELF_LABEL[s], href: href(cur, { shelf: s }), on: cur.shelf === s, testid: `things-filter-${s}` })),
            ]} />
            <Seg label="Want or yours" items={([["want", "Want"], ["owned", "Yours"]] as const).map(([v, l]) => (
              { key: v, label: l, href: href(cur, { status: status === v ? undefined : v }), on: status === v }
            ))} />
          </div>
          {shown.length === 0 ? (
            <p className="cat-none">{status === "archived" ? "Nothing put away." : status === "owned" ? "Nothing marked yours here yet." : "Nothing here yet."}</p>
          ) : (
            <ul data-testid="things-grid" className="cat-grid">
              {shown.map((t, i) => {
                const size = i === 0 ? "big" : i % 7 === 3 ? "wide" : "";
                return <li key={t.id} data-size={size}><ThingTile thing={t} size={size} /></li>;
              })}
            </ul>
          )}
          {(away > 0 || status === "archived") && (
            <Link href={status === "archived" ? "/lookbook/things" : href({}, { status: "archived" })} className="look-quiet cat-away">
              {status === "archived" ? `Back to the ${kept} you kept` : `Put away, ${away}`}
            </Link>
          )}
        </>
      )}
    </div>
  );
}
