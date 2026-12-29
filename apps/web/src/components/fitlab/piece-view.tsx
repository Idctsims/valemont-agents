import Link from "next/link";

import type { BoardPiece } from "@/lib/fitlab/fits";
import { sizeFits } from "@/lib/fitlab/match";
import type { PieceUpload } from "@/lib/fitlab/piece-uploads";
import type { SizeProfile } from "@/lib/fitlab/profile";
import type { PieceCard, PieceImage } from "@/lib/fitlab/rack";
import { shopName } from "@/lib/fitlab/shop";

import { PieceCut } from "./piece-cut";
import { PieceEdit } from "./piece-edit";
import { money, PieceImageView } from "./piece-image";
import { PieceStatus } from "./piece-status";
import { PieceUploads } from "./piece-uploads";
import { UploadScreenshots } from "./upload-screenshots";

// One piece (Fit Lab 6.2, db/098; the approved mock, owner, Dec 29): the piece
// under its own light, whether it's yours, your size in it, what it goes with
// from your closet, and the ways to fix what was read.

const COLOR = { head: "amber", outer: "sky", top: "plum", bottom: "denim", shoes: "green", accessories: "rose" } as Record<string, string>;

export function PieceView({ piece: p, profile, uploads, goes }: {
  piece: PieceCard & { images: PieceImage[]; cutoutUrl: string | null }; profile: SizeProfile | null; uploads: PieceUpload[]; goes: BoardPiece[];
}) {
  const price = money(p.price, p.currency);
  const shop = shopName(p.domain);
  const owned = p.status === "owned";
  return (
    <div className="piece">
      <div className="piece-stage" data-color={COLOR[p.slot] ?? "green"}>
        <PieceCut piece={p} />
        {!owned && price && <span className="piece-tag">{shop && <small>{shop}</small>}<b>{price}</b></span>}
      </div>
      <div className="min-w-0">
        <h1>{p.title ?? p.category}</h1>
        <p className="piece-line">
          {owned ? "In your closet." : p.status === "archived" ? "Put away." : shop ? `From ${shop}.` : "On your list."}
          {[p.brand, p.color].filter(Boolean).length > 0 && <span> {[p.brand, p.color].filter(Boolean).join(", ")}.</span>}
        </p>
        {p.sizes.length > 0 && !owned && (
          <>
            <ul data-testid="piece-sizes" className="piece-sizes">
              {p.sizes.map((s) => (
                <li key={s.label} data-fit={sizeFits(s.label, profile, p.slot, p.brand)} data-out={s.available === false}>{s.label}</li>
              ))}
            </ul>
            {profile && (
              <p data-testid="fit-badge" data-fit={p.fit} className="piece-fit">
                {p.fit === "in" ? "Your size is in stock." : p.fit === "out" ? "Not in your size right now." : "Couldn't match these to your sizes."}
              </p>
            )}
          </>
        )}
        {!profile && !owned && <p className="piece-fit"><Link href="/lookbook/profile">Add your sizes</Link> to see what fits.</p>}
        <PieceStatus id={p.id} status={p.status} url={p.url} shop={shop} />

        {goes.length > 0 && (
          <section className="piece-goes" aria-labelledby="goes-h">
            <h2 id="goes-h">Goes with</h2>
            <ul>
              {goes.map((g) => (
                <li key={g.id}><Link href={`/lookbook/rack/${g.id}`} aria-label={g.title ?? g.category}><PieceCut piece={g} /></Link></li>
              ))}
            </ul>
            <p>All in your closet.</p>
          </section>
        )}
        {p.images.length > 1 && (
          <ul className="piece-photos">
            {p.images.map((im, i) => <li key={i}><PieceImageView image={im} alt="" className="aspect-square rounded-inner" /></li>)}
          </ul>
        )}
        <PieceEdit id={p.id} title={p.title} brand={p.brand} color={p.color} category={p.category} status={p.status} slot={p.slot} notes={p.notes} />
        <PieceUploads pieceId={p.id} uploads={uploads} />
        <UploadScreenshots attachPieceId={p.id} hint="A photo of its shop page fills in the price and sizes. Any other photo just gets added." />
      </div>
    </div>
  );
}
