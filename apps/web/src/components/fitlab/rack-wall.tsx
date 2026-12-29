import Link from "next/link";

import { SLOTS, type Slot } from "@/lib/fitlab/match";
import type { PieceCard } from "@/lib/fitlab/rack";
import { shopName } from "@/lib/fitlab/shop";

import { PieceCut } from "./piece-cut";
import { money } from "./piece-image";
import { RackAddLink, type ForBuild } from "./rack-add-link";
import { ShopMenu } from "./shop-menu";

// The Rack (Fit Lab 6.2, db/098; the approved mock, owner, Dec 29): a wall of
// cubbies, lit when the piece is yours. Filters are links (?slot=, ?status=,
// ?fit=in, ?shop=), so they work with no script and survive a reload.
// Archived pieces show only under "Put away".

const PART: Record<Slot, string> = { head: "Hats", outer: "Layers", top: "Tops", bottom: "Bottoms", shoes: "Shoes", accessories: "Extras" };

export type RackSearch = { slot?: string; status?: string; fit?: string; shop?: string };

function href(cur: RackSearch, patch: Partial<RackSearch>): string {
  const next = { ...cur, ...patch };
  const q = new URLSearchParams(Object.entries(next).filter(([, v]) => v) as [string, string][]).toString();
  return q ? `/lookbook/rack?${q}` : "/lookbook/rack";
}

const tidy = (p: PieceCard) => p.title ?? p.category;

/** One cubby: yours is lit; a want is dark with its price on it, yellow when it comes in your size. */
function Cubby({ p, cutoutUrl }: { p: PieceCard; cutoutUrl: string | null }) {
  const piece = {
    id: p.id, title: p.title, category: p.category, slot: p.slot, status: p.status, color: p.color, brand: p.brand,
    price: p.price, currency: p.currency, image: p.image, cutoutUrl,
  };
  const price = money(p.price, p.currency);
  const says = p.status === "owned" ? "yours" : p.status === "archived" ? "put away" : [price ?? "a want", p.fit === "in" ? "in your size" : p.fit === "out" ? "not in your size" : null].filter(Boolean).join(", ");
  return (
    <li>
      <Link href={`/lookbook/rack/${p.id}`} data-testid="rack-piece" data-lit={p.status === "owned"} aria-label={`${tidy(p)}, ${says}`} className="cubby">
        <PieceCut piece={piece} />
        {p.status === "want" && <em data-fit={p.fit}>{price ?? "Want"}</em>}
      </Link>
    </li>
  );
}

export function RackWall({ all, cutouts, cur, adding, addUrl, forBuild }: {
  all: PieceCard[]; cutouts: Map<number, string>; cur: RackSearch; adding: boolean; addUrl: string; forBuild: ForBuild | null;
}) {
  const status = cur.status ?? "active";
  const active = all.filter((p) => p.status !== "archived");
  // Shops by name ("dxl", not "dxl.com"), each with its pieces on the Rack.
  const shopCount = new Map<string, number>();
  for (const p of active) { const s = shopName(p.domain); if (s) shopCount.set(s, (shopCount.get(s) ?? 0) + 1); }
  const shops = [...shopCount].sort(([a], [b]) => a.localeCompare(b));
  // Every filter but the slot, so each slot's count says what tapping it would show.
  const forSlots = all.filter((p) =>
    (status === "active" ? p.status !== "archived" : p.status === status)
    && (cur.fit !== "in" || p.fit === "in")
    && (!cur.shop || shopName(p.domain) === cur.shop || p.domain === cur.shop));
  const bySlot = new Map<string, number>();
  for (const p of forSlots) bySlot.set(p.slot, (bySlot.get(p.slot) ?? 0) + 1);
  const at = (slot: string) => SLOTS.indexOf(slot as (typeof SLOTS)[number]);
  const shown = forSlots.filter((p) => !cur.slot || p.slot === cur.slot).sort((a, b) => at(a.slot) - at(b.slot) || a.id - b.id);
  const lit = shown.filter((p) => p.status === "owned").length;

  return (
    <div className="rack-wall">
      <div className="look-head">
        <h1>The rack</h1>
        {!forBuild && <Link href="/lookbook/rack?adding=1#link-form" data-testid="rack-add-open" className="look-go">+ Add a piece</Link>}
      </div>
      <RackAddLink initialUrl={addUrl} forBuild={forBuild} open={adding} />
      <nav aria-label="Filters" data-testid="rack-slots" className="look-chips">
        <Link href={href(cur, { fit: cur.fit === "in" ? undefined : "in" })} data-testid="rack-fit-filter" aria-current={cur.fit === "in" ? "true" : undefined}>My size</Link>
        <Link href={href(cur, { slot: undefined })} aria-current={!cur.slot ? "true" : undefined}>All</Link>
        {SLOTS.filter((s) => bySlot.has(s) || cur.slot === s).map((s) => (
          <Link key={s} href={href(cur, { slot: s })} aria-current={cur.slot === s ? "true" : undefined}>{PART[s]}</Link>
        ))}
      </nav>
      <div className="rack-count">
        <p>
          {status === "archived" ? <><b>{shown.length}</b> put away</>
            : status === "want" ? <><b>{shown.length}</b> on your list</>
            : <><b>{lit} of {shown.length}</b> lit up</>}
        </p>
        <ShopMenu label={cur.shop ?? (status === "active" ? "Everything" : status === "want" ? "Wants" : status === "owned" ? "Yours" : "Put away")}
                  shows={([["active", "Everything"], ["owned", "Yours"], ["want", "Wants"], ["archived", "Put away"]] as const)
                    .map(([v, name]) => ({ name, on: status === v, href: href(cur, { status: v === "active" ? undefined : v }) }))}
                  shops={shops.length < 2 && !cur.shop ? [] : [{ name: "Every shop", on: !cur.shop, href: href(cur, { shop: undefined }) },
                    ...shops.map(([name, count]) => ({ name, count, on: cur.shop === name, href: href(cur, { shop: name }) }))]} />
      </div>
      <ul data-testid="rack-grid" className="cubbies">
        {shown.map((p) => <Cubby key={p.id} p={p} cutoutUrl={cutouts.get(p.id) ?? null} />)}
        {Array.from({ length: Math.max(0, 10 - shown.length) }, (_, i) => <li key={`e${i}`} aria-hidden className="cubby" />)}
      </ul>
      {shown.length === 0 && (
        <p className="rack-empty">{all.length === 0 ? "Every spot is open. Add the first piece from a link or a photo." : "Nothing here matches."}</p>
      )}
    </div>
  );
}
