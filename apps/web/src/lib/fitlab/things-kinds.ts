// Fit Lab Spaces & Gear (db/101; docs/fitlab_things.md): the non-clothing kinds
// detection reads, and the shelf each lands on (the owner's categories,
// fitlab_plan.md §0.3). The owner can move a thing between shelves.

export const THING_KINDS = ["furniture", "lighting", "decor", "electronics", "vehicle", "other"] as const;
export type ThingKind = (typeof THING_KINDS)[number];
export const SHELVES = ["spaces", "gear"] as const;
export type Shelf = (typeof SHELVES)[number];
export const SHELF_LABEL: Record<Shelf, string> = { spaces: "Spaces", gear: "Gear" };

export function isThingKind(kind: unknown): kind is ThingKind {
  return typeof kind === "string" && (THING_KINDS as readonly string[]).includes(kind);
}

/** Furniture, lighting and decor are Spaces; electronics, vehicles and everything else are Gear. */
export function shelfFor(kind: ThingKind | string): Shelf {
  return kind === "furniture" || kind === "lighting" || kind === "decor" ? "spaces" : "gear";
}

/** `?kind=` on the Spaces & Gear add form (a Find result's Save): a thing kind and its shelf, else null. */
export function thingReturn(kind: unknown): { kind: ThingKind; shelf: Shelf } | null {
  return isThingKind(kind) ? { kind, shelf: shelfFor(kind) } : null;
}

/** A thing's price for its snapshot: kept only with its currency (db/101's money CHECK); else noted, not kept. */
export function snapshotMoney(price: number | null, currency: string | null): { price: number | null; currency: string | null; note?: string } {
  if (price === null || !(price > 0)) return { price: null, currency: null };
  if (!currency) return { price: null, currency: null, note: `Price ${price} read without a currency, so not kept.` };
  return { price, currency };
}
