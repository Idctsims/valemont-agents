import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ThingView } from "@/components/fitlab/thing-view";
import { requireOwner } from "@/lib/auth";
import { showTests } from "@/lib/fitlab/marker";
import { thingCards, thingDetail } from "@/lib/fitlab/things";

export const metadata: Metadata = { title: "Spaces and gear" };

// One thing from the catalog (db/101): its pictures, price and shop, and the
// owner's changes (want or yours, its shelf, a note; put away, never deleted).

export default async function ThingPage({ params }: PageProps<"/lookbook/things/[id]">) {
  await requireOwner();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  const tests = await showTests();
  const [t, all] = await Promise.all([thingDetail(id, tests), thingCards(tests)]);
  if (!t) notFound();
  const near = all.filter((x) => x.id !== t.id && x.status !== "archived" && x.shelf === t.shelf);
  const more = [...near.filter((x) => x.kind === t.kind), ...near.filter((x) => x.kind !== t.kind)].slice(0, 4);
  return <ThingView thing={t} more={more} />;
}
