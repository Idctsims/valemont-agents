"use client";

import { useState } from "react";

import { CARDS, SETUP, field, sizeText, type SizeDraft, type SizeKey } from "@/lib/fitlab/size-fields";

import { SizeInput } from "./size-input";

// The first time (the approved mock, owner, Dec 29): one question at a time.
// Nothing is saved until the last one; every answer is the owner's.

/** The start a number shows is an answer once Next is tapped. */
function answered(p: SizeDraft, k: SizeKey): SizeDraft {
  const f = field(k);
  return f.get(p) === undefined && f.input.kind === "num" ? f.set(p, f.input.start) : p;
}

export function SizeSetup({ busy, error, onSave }: { busy: boolean; error: string | null; onSave: (p: SizeDraft) => void }) {
  const [at, setAt] = useState(0);
  const [p, setP] = useState<SizeDraft>({});
  if (at >= SETUP.length) {
    return (
      <section className="size-setup">
        <h1>That&apos;s everything.</h1>
        <p className="cat-lead">Whatever you find from now on gets checked against these.</p>
        <ul className="size-cards">
          {CARDS.map((k) => <li key={k}><button type="button" onClick={() => setAt(SETUP.indexOf(k))}><small>{field(k).label}</small><b>{sizeText(p, k) ?? "Add"}</b></button></li>)}
        </ul>
        <div className="size-next">
          <button type="button" data-testid="profile-save" className="cat-go" disabled={busy} onClick={() => onSave(p)}>{busy ? "Saving" : "Save my sizes"}</button>
        </div>
        {error && <p role="alert" data-testid="profile-error" className="mt-3 text-danger">Not saved. {error}</p>}
      </section>
    );
  }
  const k = SETUP[at];
  const f = field(k);
  const go = (next: SizeDraft) => { setP(next); setAt(at + 1); };
  const missing = f.input.kind === "pick" && f.get(p) === undefined;
  return (
    <section className="size-setup" data-testid="size-setup" data-step={k}>
      <div className="size-bars" role="progressbar" aria-label="Sizes answered" aria-valuemin={0} aria-valuemax={SETUP.length} aria-valuenow={at}>
        {SETUP.map((x, i) => <i key={x} data-on={i <= at} />)}
      </div>
      <h1>{f.ask}</h1>
      <div className="size-ask">
        <SizeInput field={f} value={f.get(p)} onChange={(v) => setP(f.set(p, v))} />
        {k === "tops" && p.tops && (
          <label className="look-check size-tall">
            <input type="checkbox" data-testid="size-tall" checked={p.tops.tall} onChange={(e) => setP(field("tall").set(p, e.target.checked ? "yes" : "no"))} />
            I need tall sizes
          </label>
        )}
      </div>
      <div className="size-next">
        {at > 0 && <button type="button" className="cat-soft" onClick={() => setAt(at - 1)}>Back</button>}
        <button type="button" data-testid="size-next" className="cat-go" disabled={missing} onClick={() => go(answered(p, k))}>Next</button>
      </div>
      {f.optional && missing && <button type="button" data-testid="size-skip" className="look-quiet" onClick={() => go(p)}>Skip this one</button>}
    </section>
  );
}
