"use client";

import { X } from "@phosphor-icons/react";
import { useEffect, useRef, useState, useTransition } from "react";

import { saveProfile } from "@/app/(app)/lookbook/profile/actions";
import type { SizeProfile } from "@/lib/fitlab/profile";
import { CARDS, DETAILS, FITS, FIT_ROWS, field, sizeText, type SizeDraft, type SizeKey } from "@/lib/fitlab/size-fields";

import { SizeInput, type SizeValue } from "./size-input";
import { SizeSetup } from "./size-setup";

// Your sizes as cards (db/096; the approved mock, owner, Dec 29): tap a size,
// change it, Done saves it. Every save is a new version in the database, so a
// fit keeps the sizes it was built under. No weight, ever.

function Sheet({ k, profile, onDone, onClose }: { k: SizeKey; profile: SizeDraft; onDone: (p: SizeDraft) => void; onClose: () => void }) {
  const f = field(k);
  const ref = useRef<HTMLDialogElement>(null);
  const [v, setV] = useState<SizeValue>(f.get(profile) ?? (f.input.kind === "num" ? f.input.start : undefined));
  useEffect(() => { ref.current?.showModal(); ref.current?.focus(); }, []);
  return (
    <dialog ref={ref} tabIndex={-1} aria-label={f.label} className="size-sheet" onClose={onClose} onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}>
      <form onSubmit={(e) => { e.preventDefault(); onDone(f.set(profile, typeof v === "string" ? v.trim() || undefined : v)); ref.current?.close(); }}>
        <header>
          <h2>{f.ask}</h2>
          <button type="button" aria-label="Close without changing" onClick={() => ref.current?.close()}><X aria-hidden size={22} /></button>
        </header>
        <SizeInput field={f} value={v} onChange={setV} />
        <button type="submit" data-testid="size-done" className="cat-go" disabled={!f.optional && v === undefined}>Done</button>
        {f.optional && f.get(profile) !== undefined && (
          <button type="button" className="look-quiet" onClick={() => { onDone(f.set(profile, undefined)); ref.current?.close(); }}>Take it off</button>
        )}
      </form>
    </dialog>
  );
}

function Brands({ brands, onChange }: { brands: { brand: string; size: string }[]; onChange: (b: { brand: string; size: string }[]) => void }) {
  const [adding, setAdding] = useState(false);
  const [brand, setBrand] = useState("");
  const [size, setSize] = useState("");
  function add(e: React.FormEvent) {
    e.preventDefault();
    if (!brand.trim() || !size.trim()) return;
    onChange([...brands.filter((b) => b.brand.toLowerCase() !== brand.trim().toLowerCase()), { brand: brand.trim(), size: size.trim() }]);
    setBrand("");
    setSize("");
    setAdding(false);
  }
  return (
    <div className="size-rows">
      {brands.map((b) => (
        <div key={b.brand}>
          <span>{b.brand}</span><b>{b.size}</b>
          <button type="button" aria-label={`Take off ${b.brand}`} onClick={() => onChange(brands.filter((x) => x.brand !== b.brand))}><X aria-hidden size={16} /></button>
        </div>
      ))}
      {adding ? (
        <form onSubmit={add}>
          <input autoFocus aria-label="Brand" className="look-in" maxLength={60} placeholder="Levi's" value={brand} onChange={(e) => setBrand(e.target.value)} />
          <input aria-label="Your size in it" className="look-in" maxLength={20} placeholder="Size" value={size} onChange={(e) => setSize(e.target.value)} />
          <button type="submit" className="cat-go" disabled={!brand.trim() || !size.trim()}>Add</button>
        </form>
      ) : brands.length < 20 && <button type="button" data-testid="size-add-brand" onClick={() => setAdding(true)}>Add a brand</button>}
    </div>
  );
}

export function SizesView({ current }: { current: SizeProfile | null }) {
  const [p, setP] = useState<SizeDraft | null>(current);
  const [open, setOpen] = useState<SizeKey | null>(null);
  const [state, setState] = useState<{ said: string | null; error: string | null }>({ said: null, error: null });
  const [busy, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const waiting = useRef<SizeDraft | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  // Leaving with a change still waiting saves it.
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    if (waiting.current) void saveProfile(waiting.current);
  }, []);

  function write(next: SizeDraft, first = false) {
    waiting.current = null;
    start(async () => {
      // One at a time, in order: each save is its own version.
      const turn = queue.current.then(() => saveProfile(next));
      queue.current = turn.catch(() => null);
      const res = await turn.catch(() => ({ ok: false as const, error: "Couldn't reach the server." }));
      setState(res.ok ? { said: "Saved.", error: null } : { said: null, error: res.error });
      if (res.ok && first) setP(next);
    });
  }
  function change(next: SizeDraft, wait = 0) {
    if (JSON.stringify(next) === JSON.stringify(p)) return;
    setP(next);
    setState({ said: null, error: null });
    if (timer.current) clearTimeout(timer.current);
    // Several taps on the fit dots in a row are one save.
    waiting.current = next;
    if (wait) timer.current = setTimeout(() => write(next), wait);
    else write(next);
  }

  if (!p) return <SizeSetup busy={busy} error={state.error} onSave={(d) => write(d, true)} />;
  const fit = p.fit ?? {};
  return (
    <div aria-busy={busy} data-testid="profile-form">
      <h1>Your sizes</h1>
      <p className="cat-lead" role="status">
        {busy ? "Saving" : state.error ? null : state.said ? <span data-testid="profile-saved">{state.said}</span> : "Tap any size to change it."}
        {!busy && state.error && (
          <span role="alert" data-testid="profile-error" className="text-danger">
            Not saved. {state.error} <button type="button" className="look-quiet" onClick={() => write(p)}>Try again</button>
          </span>
        )}
      </p>
      <ul className="size-cards">
        {CARDS.map((k) => {
          const v = sizeText(p, k);
          return <li key={k}><button type="button" data-testid={`size-card-${k}`} data-empty={!v} onClick={() => setOpen(k)}><small>{field(k).label}</small><b>{v ?? "Add"}</b></button></li>;
        })}
      </ul>
      <div className="size-two">
        <section>
          <h2>How you like it to fit</h2>
          <div className="size-fits">
            {FIT_ROWS.map(({ key, label }) => (
              <div key={key}>
                <span>{label}</span>
                <b>{FITS.find((f) => f.value === fit[key])?.label ?? "Not set"}</b>
                <i role="group" aria-label={`${label} fit`}>
                  {FITS.map((o) => (
                    <button key={o.value} type="button" data-testid={`fit-${key}-${o.value.replaceAll(" ", "-")}`} aria-label={o.label} aria-pressed={fit[key] === o.value}
                            onClick={() => change({ ...p, fit: { ...fit, [key]: o.value } }, 1200)} />
                  ))}
                </i>
              </div>
            ))}
            <p aria-hidden><span>Fitted</span><span>Oversized</span></p>
          </div>
        </section>
        <section>
          <h2>In certain brands</h2>
          <Brands brands={p.brands ?? []} onChange={(b) => change({ ...p, brands: b.length ? b : undefined })} />
          <h2>The finer details</h2>
          <div className="size-rows">
            {DETAILS.map((k) => {
              const v = sizeText(p, k);
              return <button key={k} type="button" data-testid={`size-row-${k}`} data-empty={!v} onClick={() => setOpen(k)}><span>{field(k).label}</span><b>{v ?? "Add"}</b></button>;
            })}
          </div>
        </section>
      </div>
      {open && <Sheet key={open} k={open} profile={p} onDone={(next) => change(next)} onClose={() => setOpen(null)} />}
    </div>
  );
}
