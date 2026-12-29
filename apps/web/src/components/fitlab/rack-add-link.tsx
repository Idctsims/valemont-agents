"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { chooseRow } from "@/app/(app)/lookbook/build/actions";
import { readLink, saveLink, type LinkPreview } from "@/app/(app)/lookbook/rack/actions";
import { SLOTS, SLOT_LABEL, type Slot } from "@/lib/fitlab/match";

import { money } from "./piece-image";

// Paste a link (Fit Lab 6.2). A product link is read first, and nothing is
// saved until the owner confirms its slot; a Pinterest link goes to Inspo at
// once (owner, Q3). A site that blocks servers says so, and suggests a
// screenshot, which works everywhere.

type Kind = "clothing" | "footwear" | "accessory";

/** 6.5: a finder result saved from a Build row goes back to that row as its choice. */
export type ForBuild = { build: number; item: number; slot: Slot; kind: Kind; category: string };

export function RackAddLink({ initialUrl = "", forBuild = null, open = false }: { initialUrl?: string; forBuild?: ForBuild | null; open?: boolean }) {
  const router = useRouter();
  const [url, setUrl] = useState(initialUrl);
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [slot, setSlot] = useState<Slot>(forBuild?.slot ?? "top");
  const [kind, setKind] = useState<Kind>(forBuild?.kind ?? "clothing");
  const [category, setCategory] = useState(forBuild?.category ?? "");
  const [status, setStatus] = useState<"want" | "owned">("want");
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  function read(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      setError(null);
      const res = await readLink({ url });
      if (!res.ok) return setError(res.error);
      setPreview(res.preview);
      if (res.preview.kind === "product" && res.preview.guess && !forBuild) {
        setSlot(res.preview.guess.slot);
        setKind(res.preview.guess.kind);
        setCategory(res.preview.guess.category);
      }
    });
  }

  function save() {
    if (!preview || preview.kind !== "product") return;
    start(async () => {
      const res = await saveLink({ url: preview.url, read: preview.read, slot, kind, category: category || "piece", status, reuse: !!forBuild });
      if (!res.ok) return setError(res.error);
      if (forBuild) {
        const chose = await chooseRow({ buildId: forBuild.build, itemId: forBuild.item, pieceId: res.id, excluded: false });
        if (!chose.ok) return setError(`${res.reused ? "It was already on your Rack" : "Saved to your Rack"}, but not to the build: ${chose.error}`);
        return router.push(`/lookbook/build/${forBuild.build}`);
      }
      router.push(`/lookbook/rack/${res.id}`);
    });
  }

  const p = preview?.kind === "product" ? preview : null;
  // The redesign: the form shows when the header's Add a link opened it (?adding=1), or a link was handed over.
  if (!open && !initialUrl && !forBuild) return null;
  return (
    <section id="link-form" data-testid="rack-add-link" aria-busy={busy} className="add-piece">
      {forBuild ? (
        <p data-testid="rack-for-build">
          This goes back to your build as the {forBuild.category}. <Link href={`/lookbook/build/${forBuild.build}`}>Back to the build</Link>
        </p>
      ) : <h2>Add a piece</h2>}
      <form onSubmit={read}>
        <input data-testid="rack-url" aria-label="Link" className="look-in" inputMode="url" placeholder="Paste a link from any shop" value={url}
               onChange={(e) => { setUrl(e.target.value); setPreview(null); }} />
        <div className="look-acts">
          <button type="submit" data-testid="rack-read" className={p ? "look-soft" : "look-go"} disabled={busy || !url.trim()}>
            {busy && !preview ? "Reading the page" : "Read it"}
          </button>
          {!forBuild && !p && <Link href="/lookbook/inspo?from=rack#upload-screenshots" data-testid="rack-add-screenshot" className="look-soft">Use a photo</Link>}
        </div>
      </form>

      {preview?.kind === "inspo" && (
        <p data-testid="rack-pin-added">That pin is going up on your board. Its pieces show there in about a minute. <Link href="/lookbook/inspo">Open Inspo</Link></p>
      )}

      {p && (
        <div data-testid="rack-preview" data-step={p.read.step} className="add-found">
          <h3>{p.read.title ?? p.domain}</h3>
          <p>
            {[p.read.brand, money(p.read.price, p.read.currency), p.read.color].filter(Boolean).join(", ") || p.domain}
            {p.read.sizes.length > 0 && <span>Sizes {p.read.sizes.map((s) => `${s.label}${s.available === false ? " (sold out)" : ""}`).join(", ")}</span>}
            {p.read.step === "blocked" ? <span className="text-danger">This shop won&apos;t let us read its page. Save it anyway, or use a photo.</span>
              : p.read.note ? <span>{p.read.note}</span> : null}
          </p>
          <div className="add-fields">
            <select data-testid="rack-slot" aria-label="Where it goes" className="look-pick" value={slot} disabled={!!forBuild} onChange={(e) => setSlot(e.target.value as Slot)}>
              {SLOTS.map((s) => <option key={s} value={s}>{SLOT_LABEL[s]}</option>)}
            </select>
            <select aria-label="Kind" className="look-pick" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
              <option value="clothing">Clothing</option><option value="footwear">Footwear</option><option value="accessory">Accessory</option>
            </select>
            <input aria-label="What it is" className="look-in" value={category} maxLength={80} placeholder="What it is, like hoodie" onChange={(e) => setCategory(e.target.value)} />
            <select data-testid="rack-status" aria-label="Want it or own it" className="look-pick" value={status} onChange={(e) => setStatus(e.target.value as "want" | "owned")}>
              <option value="want">I want it</option><option value="owned">I own it</option>
            </select>
          </div>
          <button type="button" data-testid="rack-save" className="look-go" disabled={busy} onClick={save}>
            {busy ? "Saving" : forBuild ? "Save it to the build" : status === "owned" ? "Light it up" : "Put it on the wall"}
          </button>
        </div>
      )}
      {error && <p role="alert" data-testid="rack-error" className="text-danger">{error}</p>}
    </section>
  );
}
