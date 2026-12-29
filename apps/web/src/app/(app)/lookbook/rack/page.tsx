import type { Metadata } from "next";

import { RackWall, type RackSearch } from "@/components/fitlab/rack-wall";
import { requireOwner } from "@/lib/auth";
import { buildReturn } from "@/lib/fitlab/build";
import { buildItem } from "@/lib/fitlab/builds";
import { cutoutUrls } from "@/lib/fitlab/fits";
import { showTests } from "@/lib/fitlab/marker";
import { rackPieces } from "@/lib/fitlab/rack";

export const metadata: Metadata = { title: "The rack" };

type Search = RackSearch & { add?: string; adding?: string; build?: string; item?: string };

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

export default async function RackPage({ searchParams }: PageProps<"/lookbook/rack">) {
  await requireOwner();
  const sp = (await searchParams) as Search;
  const tests = await showTests();
  const ret = buildReturn(sp.build, sp.item);
  const [all, forBuild] = await Promise.all([rackPieces(tests), ret ? buildItem(ret.build, ret.item, tests) : Promise.resolve(null)]);
  const cutouts = await cutoutUrls(all.map((p) => p.id), tests);
  return (
    <RackWall all={all} cutouts={cutouts} cur={{ slot: sp.slot, status: sp.status, fit: sp.fit, shop: sp.shop }}
              adding={sp.adding === "1"} addUrl={addUrl(sp.add)} forBuild={forBuild} />
  );
}
