import type { Metadata } from "next";

import { headers } from "next/headers";

import { TmdbAttribution } from "@/components/screening/attribution";
import { Find } from "@/components/screening/find";
import { requireOwner } from "@/lib/auth";
import { MARKER_HEADER, decideMarker } from "@/lib/capital/marker";
import { recentVibes } from "@/lib/screening/data";
import { parseLike } from "@/lib/screening/like";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Search · Screening Room" };

// One box: a title or a person by name, or a feeling for Wags (owner, Dec 29).
// ?like=kind:tmdbId&label=&year= arrives from a title page and runs at once.

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function FindPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOwner();
  const p = await searchParams;
  const withTests = decideMarker((await headers()).get(MARKER_HEADER), process.env).kind === "test";
  const recent = await recentVibes(await createClient(), { withTests });
  const like = parseLike(one(p.like), one(p.label), one(p.year));
  return (
    <div className="scene screen">
      <Find key={like ? `${like.kind}:${like.id}` : "new"} recent={recent} initial={like} />
      <TmdbAttribution />
    </div>
  );
}
