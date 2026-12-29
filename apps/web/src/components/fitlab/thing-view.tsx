import type { ThingCard } from "@/lib/fitlab/things";
import { shopName } from "@/lib/fitlab/shop";

import { asPiece, ThingTile } from "./catalog";
import { PieceCut } from "./piece-cut";
import { money, PieceImageView } from "./piece-image";
import { ThingEdit } from "./thing-edit";

// One thing from the catalog (db/101; the approved mock, owner, Dec 29): the
// thing on its own color, its price, the shop, and more like it.

export function ThingView({ thing: t, more }: { thing: ThingCard; more: ThingCard[] }) {
  const price = money(t.price, t.currency);
  const shop = shopName(t.domain);
  return (
    <div className="catalog cat-page">
      <div className="cat-stage" data-kind={t.kind}><PieceCut piece={asPiece(t)} /></div>
      <div className="min-w-0">
        {(t.brand ?? shop) && <p className="cat-brand">{t.brand ?? shop}</p>}
        <h1>{t.title ?? t.category}</h1>
        <p className="cat-price">{t.status === "owned" ? "Yours" : t.status === "archived" ? "Put away" : price ?? "No price yet"}</p>
        <ThingEdit id={t.id} status={t.status} shelf={t.shelf} notes={t.notes} url={t.url} shop={shop}
                   facts={[["What it is", t.category], [t.status === "owned" ? "Paid about" : null, price], ["Color", t.color], ["From", shop]]
                     .filter((f): f is [string, string] => Boolean(f[0] && f[1]))} />
        {t.images.length > 1 && (
          <ul className="piece-photos">
            {t.images.slice(1).map((im, i) => <li key={i}><PieceImageView image={im} alt="" className="aspect-square rounded-inner" /></li>)}
          </ul>
        )}
        {more.length > 0 && (
          <section aria-labelledby="more-h">
            <h2 id="more-h">{t.shelf === "spaces" ? "Also for your space" : "More gear"}</h2>
            <ul className="cat-more">{more.map((m) => <li key={m.id}><ThingTile thing={m} /></li>)}</ul>
          </section>
        )}
      </div>
    </div>
  );
}
