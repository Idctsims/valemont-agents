"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { saveItem } from "@/app/(app)/lookbook/rack/actions";
import { button } from "@/components/ui/button";
import type { ExtractionItem, ProductPage } from "@/lib/fitlab/data";
import { SLOTS, SLOT_LABEL, type Slot } from "@/lib/fitlab/match";

import { money } from "./piece-image";

// Save to Rack from a screenshot's item (Fit Lab 6.2). On a product-page
// screenshot, the product's title, price and sizes come with it, and the
// image is cropped to the product photo; otherwise the item's own box.

const field =
  "tap w-full rounded-inner border border-border bg-surface-2 px-3 text-base text-text focus-visible:outline-2 focus-visible:outline-accent";
const WORN = new Set(["clothing", "footwear", "accessory"]);

export function SaveToRack({ item, page, onlyWorn }: { item: ExtractionItem; page: ProductPage | null; onlyWorn: boolean }) {
  // The page's product is this item when the call said so, or when it's the only worn item.
  const isProduct = !!page && (page.item_index === item.idx || (page.item_index === null && onlyWorn));
  const [slot, setSlot] = useState<Slot>((item.slot as Slot) ?? "accessories");
  const [status, setStatus] = useState<"want" | "owned">("want");
  const [useProduct, setUseProduct] = useState(isProduct);
  const [saved, setSaved] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  if (!WORN.has(item.kind)) {
    return <p className="text-sm text-text-muted">Things you don&apos;t wear go to Spaces and Gear in a later phase.</p>;
  }

  function save() {
    start(async () => {
      const p = useProduct && page ? page : null;
      const res = await saveItem({
        itemId: item.id, slot, status, category: item.category,
        title: p?.title ?? null, brand: p?.brand ?? item.brand_guess, color: p?.color ?? item.attributes.color ?? null,
        price: p?.price ?? null, currency: p?.currency ?? null, sizes: p?.sizes ?? [], useProductPhoto: !!p?.photo_box,
      });
      if (res.ok) {
        setSaved(res.id);
        setError(null);
      } else setError(res.error);
    });
  }

  if (saved) {
    return (
      <p data-testid="rack-saved" className="text-sm text-text">
        On your Rack. <Link href={`/lookbook/rack/${saved}`} className="text-accent-ink underline underline-offset-4">Open it</Link>
      </p>
    );
  }
  return (
    <div data-testid="save-to-rack" aria-busy={busy} className="flex flex-col gap-3 rounded-card border border-border bg-surface p-4">
      {page && (
        <label className="flex items-start gap-3 text-sm text-text">
          <input type="checkbox" className="mt-1 size-5 accent-accent" checked={useProduct} onChange={(e) => setUseProduct(e.target.checked)} />
          <span>
            From the product page: {[page.title, money(page.price, page.currency)].filter(Boolean).join(", ") || "its details"}
            {page.sizes.length > 0 && <span className="block text-xs text-text-muted">Sizes: {page.sizes.map((s) => s.label).join(", ")}</span>}
          </span>
        </label>
      )}
      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1.5"><span className="text-sm text-text">Slot</span>
          <select data-testid="save-slot" className={field} value={slot} onChange={(e) => setSlot(e.target.value as Slot)}>
            {SLOTS.map((s) => <option key={s} value={s}>{SLOT_LABEL[s]}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1.5"><span className="text-sm text-text">Want or own</span>
          <select className={field} value={status} onChange={(e) => setStatus(e.target.value as "want" | "owned")}>
            <option value="want">Want</option><option value="owned">Own it</option>
          </select>
        </label>
      </div>
      <div>
        <button type="button" data-testid="save-to-rack-button" className={button.primary} disabled={busy} onClick={save}>
          {busy ? "Saving" : "Save to Rack"}
        </button>
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </div>
  );
}
