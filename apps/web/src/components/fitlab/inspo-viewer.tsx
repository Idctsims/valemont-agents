"use client";

import { useState, useTransition } from "react";

import { saveBox } from "@/app/(app)/lookbook/inspo/actions";
import { button, chip } from "@/components/ui/button";
import type { ExtractionDetail, ExtractionItem } from "@/lib/fitlab/data";
import { isThingKind } from "@/lib/fitlab/things-kinds";

import { FindIt } from "./find-it";
import { money } from "./piece-image";
import { SaveToThings } from "./save-to-things";
import { SaveToRack } from "./save-to-rack";

// One Inspo result (db/096): the image with a box and a chip per item found,
// and the chosen item's attributes and confidence. A box can be nudged: each
// save is a new row, the detection itself never changes. Save to Rack (6.2)
// makes a piece of a worn item; on a product-page screenshot it carries the
// product's details. Find it (6.4) searches the exact item and similar ones.

type Box = [number, number, number, number];
const STEP = 10;
const SLOT: Record<string, string> = { head: "Head", outer: "Outer", top: "Top", bottom: "Bottom", shoes: "Shoes", accessories: "Accessories" };

function pct(b: Box): React.CSSProperties {
  return { left: `${b[0] / 10}%`, top: `${b[1] / 10}%`, width: `${(b[2] - b[0]) / 10}%`, height: `${(b[3] - b[1]) / 10}%` };
}

function nudge(b: Box, edge: number, delta: number): Box {
  const next = [...b] as Box;
  next[edge] = Math.max(0, Math.min(1000, next[edge] + delta));
  if (next[0] >= next[2] || next[1] >= next[3]) return b;
  return next;
}

function Stepper({ label, onMinus, onPlus }: { label: string; onMinus: () => void; onPlus: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-inner border border-border px-2">
      <span className="text-sm text-text">{label}</span>
      <span className="flex">
        <button type="button" aria-label={`${label} minus`} className={button.ghost} onClick={onMinus}>−</button>
        <button type="button" aria-label={`${label} plus`} className={button.ghost} onClick={onPlus}>+</button>
      </span>
    </div>
  );
}

function Details({ item }: { item: ExtractionItem }) {
  const attrs = Object.entries(item.attributes);
  const conf = Object.entries(item.confidence);
  return (
    <div data-testid="inspo-item" className="flex flex-col gap-3">
      <p className="font-display text-3xl text-text">{item.category}</p>
      <p className="text-sm text-text-muted">
        {item.kind}
        {item.slot ? `, ${SLOT[item.slot] ?? item.slot}` : ""}
        {item.slot_flagged ? " (a guess: no rule knew this one)" : ""}
        {item.brand_guess ? `. Brand guess: ${item.brand_guess}` : ""}
      </p>
      {attrs.length > 0 && (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          {attrs.map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="label-mono text-text-muted">{k}</dt>
              <dd className="mt-0.5 text-text">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {conf.length > 0 && (
        <p className="font-mono text-xs text-text-muted">
          Confidence: {conf.map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(", ")}
        </p>
      )}
    </div>
  );
}

export function InspoViewer({ detail }: { detail: ExtractionDetail }) {
  const [selected, setSelected] = useState<number>(detail.items[0]?.id ?? 0);
  const [boxes, setBoxes] = useState<Record<number, Box>>(() => Object.fromEntries(detail.items.map((i) => [i.id, i.box])));
  const [adjusting, setAdjusting] = useState(false);
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const item = detail.items.find((i) => i.id === selected) ?? null;
  // At most ~55% of the screen's height (a phone screenshot is tall), so the
  // chips and the item's details show without scrolling past the image.
  const aspect = {
    aspectRatio: `${detail.width} / ${detail.height}`,
    width: `min(100%, calc(55svh * ${detail.width} / ${detail.height}))`,
  };

  function move(edge: number, delta: number) {
    if (!item) return;
    setBoxes((prev) => ({ ...prev, [item.id]: nudge(prev[item.id], edge, delta) }));
  }

  function save() {
    if (!item) return;
    start(async () => {
      const res = await saveBox({ itemId: item.id, box: boxes[item.id] });
      if (res.ok) {
        setAdjusting(false);
        setError(null);
      } else setError(res.error);
    });
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2" aria-busy={busy}>
      <div className="mx-auto w-full max-w-md lg:max-w-none">
        <div data-testid="inspo-image" className="relative mx-auto overflow-hidden rounded-inner bg-surface-2" style={aspect}>
          {detail.imageUrl ? (
            // A signed, private, 10-minute link from our own bucket: next/image can't optimize it.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={detail.imageUrl} alt="The shared image" className="absolute inset-0 size-full object-cover" />
          ) : (
            <div className="imagery-sample absolute inset-0 flex items-center justify-center">
              <span className="glass rounded-inner px-3 py-2 text-sm text-text">No image stored for this one</span>
            </div>
          )}
          {detail.items.map((i) => (
            <button key={i.id} type="button" aria-label={`Select ${i.category}`} onClick={() => setSelected(i.id)}
                    data-testid="inspo-box"
                    className={`absolute rounded-inner border-2 ${i.id === selected ? "border-accent" : "border-dashed border-text"}`}
                    style={pct(boxes[i.id])} />
          ))}
        </div>
        <div className="scroll-row mt-4 flex gap-2 overflow-x-auto" role="group" aria-label="Items found">
          {detail.items.map((i) => (
            <button key={i.id} type="button" data-testid="inspo-chip" aria-pressed={i.id === selected}
                    className={`${chip(i.id === selected)} shrink-0`} onClick={() => { setSelected(i.id); setAdjusting(false); }}>
              {i.category}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-5">
        {detail.page && (
          <div data-testid="inspo-product-page" className="rounded-inner border border-accent px-4 py-3">
            <p className="label-mono text-text-muted">Product page</p>
            <p className="mt-1 text-base text-text">
              {[detail.page.title, detail.page.brand, money(detail.page.price, detail.page.currency)].filter(Boolean).join(", ") || "A shop's product page"}
            </p>
          </div>
        )}
        {item ? <Details item={item} /> : <p className="text-sm text-text-muted">Nothing was found in this image.</p>}
        {item && (isThingKind(item.kind) ? (
          <SaveToThings key={item.id} item={item} stored={detail.stored} />
        ) : (
          <SaveToRack key={item.id} item={item} page={detail.page}
                      onlyWorn={detail.items.filter((i) => ["clothing", "footwear", "accessory"].includes(i.kind)).length === 1} />
        ))}
        {item && (
          <FindIt key={`find-${item.id}`} item={item} box={boxes[item.id]} imageUrl={detail.imageUrl}
                  saveHref={isThingKind(item.kind) ? (link) => `/lookbook/things?add=${encodeURIComponent(link)}&kind=${item.kind}#link-form` : undefined} />
        )}
        {item && !adjusting && (
          <div>
            <button type="button" data-testid="inspo-adjust" className={button.secondary} onClick={() => setAdjusting(true)}>
              Adjust the box
            </button>
          </div>
        )}
        {item && adjusting && (
          <div className="flex flex-col gap-3 rounded-card border border-border bg-surface p-4">
            <p className="text-sm text-text-muted">Move each edge, then save. The original detection is kept.</p>
            <div className="grid grid-cols-2 gap-2">
              <Stepper label="Left" onMinus={() => move(0, -STEP)} onPlus={() => move(0, STEP)} />
              <Stepper label="Right" onMinus={() => move(2, -STEP)} onPlus={() => move(2, STEP)} />
              <Stepper label="Top" onMinus={() => move(1, -STEP)} onPlus={() => move(1, STEP)} />
              <Stepper label="Bottom" onMinus={() => move(3, -STEP)} onPlus={() => move(3, STEP)} />
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" data-testid="inspo-save-box" className={button.primary} disabled={busy} onClick={save}>Save the box</button>
              <button type="button" className={button.ghost} onClick={() => { setBoxes((p) => ({ ...p, [item.id]: item.box })); setAdjusting(false); }}>
                Cancel
              </button>
            </div>
          </div>
        )}
        {error && <p role="alert" data-testid="inspo-error" className="text-sm text-danger">{error}</p>}
      </div>
    </div>
  );
}
