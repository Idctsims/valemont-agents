import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { LookbookHeader } from "@/components/fitlab/lookbook-header";
import { PieceImageView, money } from "@/components/fitlab/piece-image";
import { ThingEdit } from "@/components/fitlab/thing-edit";
import { requireOwner } from "@/lib/auth";
import { showTests } from "@/lib/fitlab/marker";
import { shopName } from "@/lib/fitlab/shop";
import { thingDetail } from "@/lib/fitlab/things";
import { SHELF_LABEL } from "@/lib/fitlab/things-kinds";

export const metadata: Metadata = { title: "Spaces & Gear" };

// One thing in Spaces & Gear (db/101): its pictures, price and shop link, and
// the owner's edits (want or own, shelf, notes; archived, never deleted).

export default async function ThingPage({ params }: PageProps<"/lookbook/things/[id]">) {
  await requireOwner();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  const t = await thingDetail(id, await showTests());
  if (!t) notFound();
  const price = money(t.price, t.currency);
  return (
    <>
      <LookbookHeader title={t.title ?? t.category}
                      summary={[SHELF_LABEL[t.shelf], t.category, t.brand, price, t.color].filter(Boolean).join(" · ")} />
      <div className="grid gap-8 lg:grid-cols-2">
        <div className="flex flex-col gap-3">
          <PieceImageView image={t.images[0] ?? null} alt={t.title ?? t.category} className="mx-auto aspect-square w-full max-w-md rounded-inner bg-surface" />
          {t.images.length > 1 && (
            <ul className="grid grid-cols-4 gap-2">
              {t.images.slice(1).map((im, i) => (
                <li key={i}><PieceImageView image={im} alt="" className="aspect-square rounded-tile bg-surface" /></li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex flex-col gap-6">
          {t.url && (
            <a href={t.url} target="_blank" rel="noopener noreferrer" data-testid="thing-link"
               className="tap inline-flex items-center text-sm text-accent-ink underline underline-offset-4">
              Open on {shopName(t.domain)}
            </a>
          )}
          <ThingEdit id={t.id} status={t.status} shelf={t.shelf} notes={t.notes} />
          <Link href="/lookbook/things" className="tap inline-flex items-center text-sm text-accent-ink underline underline-offset-4">Back to Spaces & Gear</Link>
        </div>
      </div>
    </>
  );
}
