import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PieceView } from "@/components/fitlab/piece-view";
import { requireOwner } from "@/lib/auth";
import { outfitFor } from "@/lib/fitlab/board";
import { boardPalette, cutoutUrls } from "@/lib/fitlab/fits";
import { showTests } from "@/lib/fitlab/marker";
import { pieceUploads } from "@/lib/fitlab/piece-uploads";
import type { SizeProfile } from "@/lib/fitlab/profile";
import { pieceDetail } from "@/lib/fitlab/rack";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Piece" };

// One piece (Fit Lab 6.2, db/098): its images, what was read about it and
// how, every size marked against the size profile, the link, and the edits.

export default async function PiecePage({ params }: PageProps<"/lookbook/rack/[id]">) {
  await requireOwner();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  const tests = await showTests();
  const p = await pieceDetail(id, tests);
  if (!p) notFound();
  const supabase = await createClient();
  const [{ data: prof }, uploads, pieces, cutouts] = await Promise.all([
    supabase.from("size_profiles").select("profile").eq("is_test", tests).order("version", { ascending: false }).limit(1).maybeSingle(),
    pieceUploads(p.id, tests), boardPalette(tests), cutoutUrls([p.id], tests),
  ]);
  const profile = (prof?.profile as SizeProfile | undefined) ?? null;
  const goes = outfitFor(pieces.filter((x) => x.slot !== p.slot), p.id).map((i) => pieces.find((x) => x.id === i)!);
  return <PieceView piece={{ ...p, cutoutUrl: cutouts.get(p.id) ?? null }} profile={profile} uploads={uploads} goes={goes} />;
}
