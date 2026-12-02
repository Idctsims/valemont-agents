import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { PieceDetailsEdit } from "@/components/fitlab/piece-details-edit";
import { PieceEdit } from "@/components/fitlab/piece-edit";
import { PieceUploads } from "@/components/fitlab/piece-uploads";
import { UploadScreenshots } from "@/components/fitlab/upload-screenshots";
import { FitBadge, PieceImageView, money } from "@/components/fitlab/piece-image";
import { LookbookHeader } from "@/components/fitlab/lookbook-header";
import { requireOwner } from "@/lib/auth";
import { showTests } from "@/lib/fitlab/marker";
import { SLOT_LABEL } from "@/lib/fitlab/match";
import { pieceUploads } from "@/lib/fitlab/piece-uploads";
import { shopName } from "@/lib/fitlab/shop";
import { pieceDetail } from "@/lib/fitlab/rack";
import { createClient } from "@/lib/supabase/server";
import { sizeFits } from "@/lib/fitlab/match";
import type { SizeProfile } from "@/lib/fitlab/profile";

export const metadata: Metadata = { title: "Piece" };

// One piece (Fit Lab 6.2, db/098): its images, what was read about it and
// how, every size marked against the size profile, the link, and the edits.

const STEP: Record<string, string> = {
  screenshot: "Read from your screenshot",
  shopify: "Read from the store's product data",
  jsonld: "Read from the page's product data",
  availability_map: "Read from the page's size list",
  og: "Read from the page's preview tags",
  blocked: "The site blocked the read",
  manual: "Entered by hand",
};

export default async function PiecePage({ params }: PageProps<"/lookbook/rack/[id]">) {
  await requireOwner();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  const tests = await showTests();
  const p = await pieceDetail(id, tests);
  if (!p) notFound();
  const supabase = await createClient();
  const { data: prof } = await supabase.from("size_profiles").select("profile").eq("is_test", tests)
    .order("version", { ascending: false }).limit(1).maybeSingle();
  const profile = (prof?.profile as SizeProfile | undefined) ?? null;
  const price = money(p.price, p.currency);
  const uploads = await pieceUploads(p.id, tests);

  return (
    <>
      <LookbookHeader
        title={p.title ?? p.category}
        summary={[SLOT_LABEL[p.slot as keyof typeof SLOT_LABEL] ?? p.slot, p.brand, price, p.color].filter(Boolean).join(" · ")}
      >
        <PieceDetailsEdit id={p.id} title={p.title} brand={p.brand} color={p.color} category={p.category} />
      </LookbookHeader>
      <div className="grid gap-8 lg:grid-cols-2">
        <div className="flex flex-col gap-3">
          <PieceImageView image={p.images[0] ?? null} alt={p.title ?? p.category} className="mx-auto aspect-square w-full max-w-md rounded-inner" />
          {p.images.length > 1 && (
            <ul className="grid grid-cols-4 gap-2">
              {p.images.slice(1).map((im, i) => (
                <li key={i}><PieceImageView image={im} alt="" className="aspect-square rounded-inner" /></li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex flex-col gap-6">
          <div className="flex flex-wrap items-center gap-3">
            <FitBadge fit={p.fit} size={p.fitSize} />
            {p.step && <span className="text-sm text-text-muted">{STEP[p.step] ?? p.step}</span>}
          </div>
          {!profile && (
            <p className="text-sm text-text-muted">
              Fill in your <Link href="/lookbook/profile" className="text-accent-ink underline underline-offset-4">size profile</Link> to see what fits.
            </p>
          )}
          {p.sizes.length > 0 ? (
            <ul data-testid="piece-sizes" className="flex flex-wrap gap-2">
              {p.sizes.map((s) => {
                const f = sizeFits(s.label, profile, p.slot, p.brand);
                return (
                  <li key={s.label} className={`rounded-pill border px-3 py-1 text-sm ${
                    f === "in" ? "border-hit text-hit" : "border-border text-text-muted"} ${s.available === false ? "line-through" : ""}`}>
                    {s.label}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-text-muted">No sizes were read. Add a screenshot of the product page with the sizes showing, below.</p>
          )}
          {p.url && (
            <a href={p.url} target="_blank" rel="noopener noreferrer" data-testid="piece-link"
               className="tap inline-flex items-center text-sm text-accent-ink underline underline-offset-4">
              Open on {shopName(p.domain)}
            </a>
          )}
          <PieceEdit id={p.id} status={p.status} slot={p.slot} notes={p.notes} />
          <PieceUploads pieceId={p.id} uploads={uploads} />
          <UploadScreenshots attachPieceId={p.id}
                             hint="A screenshot of its product page (sizes showing) gives it a price and sizes once read; any photo of it can be added as a picture." />
          <Link href="/lookbook/rack" className="tap inline-flex items-center text-sm text-accent-ink underline underline-offset-4">Back to the Rack</Link>
        </div>
      </div>
    </>
  );
}
