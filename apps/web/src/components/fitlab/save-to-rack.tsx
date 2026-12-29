"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { saveItem } from "@/app/(app)/lookbook/rack/actions";
import type { ExtractionItem, ProductPage } from "@/lib/fitlab/data";
import { SLOTS, SLOT_LABEL, type Slot } from "@/lib/fitlab/match";

import { money } from "./piece-image";

// Save to Rack from a screenshot's item (Fit Lab 6.2). On a product-page
// screenshot, the product's title, price and sizes come with it, and the
// image is cropped to the product photo; otherwise the item's own box.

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

  if (!WORN.has(item.kind)) return null;  // Spaces & Gear's (save-to-things.tsx)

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
      <p data-testid="rack-saved" className="looked-saved">
        {status === "owned" ? "In your closet." : "On your list."} <Link href={`/lookbook/rack/${saved}`}>Open it</Link>
      </p>
    );
  }
  return (
    <div data-testid="save-to-rack" aria-busy={busy} className="look-save">
      {page && (
        <label className="look-check">
          <input type="checkbox" checked={useProduct} onChange={(e) => setUseProduct(e.target.checked)} />
          <span>
            Use the shop&apos;s details: {[page.title, money(page.price, page.currency)].filter(Boolean).join(", ") || "name, price and sizes"}
            {page.sizes.length > 0 && <small>Sizes {page.sizes.map((s) => s.label).join(", ")}</small>}
          </span>
        </label>
      )}
      <div className="look-acts">
        <select data-testid="save-slot" aria-label="Where it goes" className="look-pick" value={slot} onChange={(e) => setSlot(e.target.value as Slot)}>
          {SLOTS.map((s) => <option key={s} value={s}>{SLOT_LABEL[s]}</option>)}
        </select>
        <select aria-label="Want it or own it" className="look-pick" value={status} onChange={(e) => setStatus(e.target.value as "want" | "owned")}>
          <option value="want">I want it</option><option value="owned">I own it</option>
        </select>
        <button type="button" data-testid="save-to-rack-button" className="look-go" disabled={busy} onClick={save}>
          {busy ? "Saving" : "Save to closet"}
        </button>
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </div>
  );
}
