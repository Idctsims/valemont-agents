"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { saveBox } from "@/app/(app)/lookbook/inspo/actions";
import { lookName, pinsFor } from "@/lib/fitlab/design";
import type { ExtractionDetail, ExtractionItem } from "@/lib/fitlab/data";
import { isThingKind, SHELF_LABEL, shelfFor } from "@/lib/fitlab/things-kinds";

import { FindIt } from "./find-it";
import { money, PieceImageView } from "./piece-image";
import { SaveToThings } from "./save-to-things";
import { SaveToRack } from "./save-to-rack";

// One Inspo look (db/096; the approved mock, owner, Dec 29): the photo with a
// numbered dot on each piece, and the pieces as a list that opens in place:
// save it, find it, or see what was read. A box can be nudged: each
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
    <div className="look-step">
      {label}
      <span>
        <button type="button" aria-label={`${label} minus`} onClick={onMinus}>−</button>
        <button type="button" aria-label={`${label} plus`} onClick={onPlus}>+</button>
      </span>
    </div>
  );
}

function Read({ item }: { item: ExtractionItem }) {
  const facts = [
    ["Kind", item.kind],
    ...(item.slot ? [["Where", `${SLOT[item.slot] ?? item.slot}${item.slot_flagged ? " (a guess)" : ""}`]] : []),
    ...(item.brand_guess ? [["Brand, a guess", item.brand_guess]] : []),
    ...Object.entries(item.attributes),
    ...Object.entries(item.confidence).map(([k, v]) => [`Sure of the ${k}`, `${Math.round(v * 100)}%`]),
  ];
  return <dl className="look-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

export type Like = Record<number, { id: number; status: string; title: string } | null>;

export function InspoViewer({ detail, like, children }: { detail: ExtractionDetail; like: Like; children?: React.ReactNode }) {
  // One piece is the whole point of its photo, so it starts open.
  const [selected, setSelected] = useState<number | null>(detail.items.length === 1 ? detail.items[0].id : null);
  const [boxes, setBoxes] = useState<Record<number, Box>>(() => Object.fromEntries(detail.items.map((i) => [i.id, i.box])));
  const [adjusting, setAdjusting] = useState(false);
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const pins = pinsFor(detail.items.map((i) => ({ id: i.id, box: boxes[i.id] })));

  function pick(id: number, open?: boolean) {
    setAdjusting(false);
    setSelected((s) => (s === id && !open ? null : id));
  }

  function move(id: number, edge: number, delta: number) {
    setBoxes((prev) => ({ ...prev, [id]: nudge(prev[id], edge, delta) }));
  }

  function save(id: number) {
    start(async () => {
      const res = await saveBox({ itemId: id, box: boxes[id] });
      if (res.ok) {
        setAdjusting(false);
        setError(null);
      } else setError(res.error);
    });
  }

  function note(i: ExtractionItem) {
    if (isThingKind(i.kind)) return `For your ${SHELF_LABEL[shelfFor(i.kind)].toLowerCase()}`;
    const p = like[i.id];
    return p ? (p.status === "owned" ? "You have one like it" : "One like it is on your list") : "Not in your closet";
  }

  const worn = detail.items.filter((i) => !isThingKind(i.kind)).length;
  return (
    <div className="looked" aria-busy={busy}>
      <div data-testid="inspo-image" className="looked-photo" style={{ "--ar": detail.width / detail.height } as React.CSSProperties}>
        {detail.imageUrl ? (
          // A signed, private, 10-minute link from our own bucket: next/image can't optimize it.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={detail.imageUrl} alt="The look" />
        ) : <p>This photo wasn&apos;t kept.</p>}
        {selected !== null && boxes[selected] && <span aria-hidden className="looked-box" style={pct(boxes[selected])} />}
        {pins.map((p) => (
          <button key={p.id} type="button" data-testid="inspo-box" aria-pressed={p.id === selected} className="look-dot"
                  aria-label={`${p.n}, ${detail.items[p.n - 1].category}`} onClick={() => pick(p.id, true)}
                  style={{ left: `${p.left}%`, top: `${p.top}%` }}>
            {p.n}
          </button>
        ))}
      </div>

      <div className="min-w-0">
        <h1>{lookName(detail.items)}</h1>
        {detail.page && (
          <p data-testid="inspo-product-page" className="looked-shop">
            From a shop&apos;s page: {[detail.page.title, detail.page.brand, money(detail.page.price, detail.page.currency)].filter(Boolean).join(", ") || "details below"}
          </p>
        )}
        {children}
        {detail.items.length === 0 && <p className="mt-4 text-text-muted">Try a clearer photo, or one that shows the whole outfit.</p>}
        <ol className="looked-list">
          {detail.items.map((i, k) => (
            <li key={i.id} data-open={i.id === selected}>
              <button type="button" data-testid="inspo-chip" aria-expanded={i.id === selected} className="looked-row" onClick={() => pick(i.id)}>
                <i>{k + 1}</i>
                {detail.imageUrl && <PieceImageView image={{ url: detail.imageUrl, crop: boxes[i.id], width: detail.width, height: detail.height }} alt="" className="looked-crop" />}
                <span><b>{i.category.charAt(0).toUpperCase() + i.category.slice(1)}</b>{note(i)}</span>
              </button>
              {i.id === selected && (
                <div data-testid="inspo-item" className="looked-open">
                  {like[i.id] && <Link href={`/lookbook/rack/${like[i.id]!.id}`} className="looked-like">See your {like[i.id]!.title}</Link>}
                  {isThingKind(i.kind) ? <SaveToThings item={i} stored={detail.stored} /> : <SaveToRack item={i} page={detail.page} onlyWorn={worn === 1} />}
                  <FindIt item={i} box={boxes[i.id]} imageUrl={detail.imageUrl}
                          saveHref={isThingKind(i.kind) ? (link) => `/lookbook/things?add=${encodeURIComponent(link)}&kind=${i.kind}#link-form` : undefined} />
                  <details className="looked-more">
                    <summary data-testid="inspo-read">What was read</summary>
                    <Read item={i} />
                    {!adjusting ? (
                      <button type="button" data-testid="inspo-adjust" className="look-soft" onClick={() => setAdjusting(true)}>Fix the box</button>
                    ) : (
                      <>
                        <p>Move the edges until the box fits {detail.imageUrl ? "the piece" : "it"}.</p>
                        <div className="look-steps">
                          {([["Left", 0], ["Right", 2], ["Top", 1], ["Bottom", 3]] as const).map(([label, edge]) => (
                            <Stepper key={label} label={label} onMinus={() => move(i.id, edge, -STEP)} onPlus={() => move(i.id, edge, STEP)} />
                          ))}
                        </div>
                        <div className="look-acts">
                          <button type="button" data-testid="inspo-save-box" className="look-go" disabled={busy} onClick={() => save(i.id)}>Save the box</button>
                          <button type="button" className="look-soft" onClick={() => { setBoxes((p) => ({ ...p, [i.id]: i.box })); setAdjusting(false); }}>Cancel</button>
                        </div>
                      </>
                    )}
                  </details>
                </div>
              )}
            </li>
          ))}
        </ol>
        {error && <p role="alert" data-testid="inspo-error" className="text-sm text-danger">{error}</p>}
      </div>
    </div>
  );
}
