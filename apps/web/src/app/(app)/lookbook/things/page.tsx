import type { Metadata } from "next";

import { Catalog, type CatalogSearch } from "@/components/fitlab/catalog";
import { requireOwner } from "@/lib/auth";
import { showTests } from "@/lib/fitlab/marker";
import { thingCards } from "@/lib/fitlab/things";
import { thingReturn } from "@/lib/fitlab/things-kinds";

export const metadata: Metadata = { title: "Spaces and gear" };

// Spaces and gear (db/101; docs/fitlab_things.md): the things that aren't
// clothes, kept from Inspo or a link. A Find result's Save arrives as
// ?add=<link>&kind=<kind>; the page's Add as ?adding=1.

type Search = CatalogSearch & { add?: string; kind?: string; adding?: string };

function addUrl(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 2048) return "";
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : "";
  } catch {
    return "";
  }
}

export default async function ThingsPage({ searchParams }: PageProps<"/lookbook/things">) {
  await requireOwner();
  const sp = (await searchParams) as Search;
  const all = await thingCards(await showTests());
  return (
    <Catalog all={all} cur={{ shelf: sp.shelf, status: sp.status }} adding={sp.adding === "1"} addUrl={addUrl(sp.add)}
             kind={thingReturn(sp.kind)?.kind ?? "other"} />
  );
}
