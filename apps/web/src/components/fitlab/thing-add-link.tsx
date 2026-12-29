"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { readLink, type LinkPreview } from "@/app/(app)/lookbook/rack/actions";
import { saveThingLink } from "@/app/(app)/lookbook/things/actions";
import { SHELF_LABEL, SHELVES, THING_KINDS, shelfFor, type Shelf, type ThingKind } from "@/lib/fitlab/things-kinds";

import { money } from "./piece-image";

// Add a shop link to Spaces & Gear (db/101): read like the Rack's (title,
// brand, price, photos), then kept on a shelf. A Find result's Save opens this
// with the link filled in and the thing's kind and shelf chosen.

const KIND_LABEL: Record<ThingKind, string> = {
  furniture: "Furniture", lighting: "Lighting", decor: "Decor", electronics: "Electronics", vehicle: "Vehicle", other: "Other",
};

export function ThingAddLink({ initialUrl = "", kind: initialKind = "other", open = false }: { initialUrl?: string; kind?: ThingKind; open?: boolean }) {
  const router = useRouter();
  const [url, setUrl] = useState(initialUrl);
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [kind, setKind] = useState<ThingKind>(initialKind);
  const [shelf, setShelf] = useState<Shelf>(shelfFor(initialKind));
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState<"want" | "owned">("want");
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  if (!open && !initialUrl) return null;

  function read(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      setError(null);
      const res = await readLink({ url });
      if (!res.ok) return setError(res.error);
      setPreview(res.preview);
    });
  }

  function save() {
    if (!preview || preview.kind !== "product") return;
    start(async () => {
      const res = await saveThingLink({ url: preview.url, read: preview.read, kind, shelf, category: category || KIND_LABEL[kind].toLowerCase(), status });
      if (!res.ok) return setError(res.error);
      router.push(`/lookbook/things/${res.id}`);
    });
  }

  const p = preview?.kind === "product" ? preview : null;
  return (
    <section id="link-form" data-testid="things-add-link" aria-busy={busy} className="add-piece">
      <h2>Add something</h2>
      <form onSubmit={read}>
        <input data-testid="things-url" aria-label="Link" className="look-in" inputMode="url" placeholder="Paste a link from any shop" value={url}
               onChange={(e) => { setUrl(e.target.value); setPreview(null); }} />
        <div className="look-acts">
          <button type="submit" data-testid="things-read" className={p ? "cat-soft" : "cat-go"} disabled={busy || !url.trim()}>
            {busy && !preview ? "Reading the page" : "Read it"}
          </button>
          {!p && <Link href="/lookbook/inspo?from=things#upload-screenshots" data-testid="things-add-screenshot" className="cat-soft">Use a photo</Link>}
        </div>
      </form>
      {preview?.kind === "inspo" && <p>That pin is going up on your board. Its things show there in about a minute.</p>}
      {p && (
        <div data-testid="things-preview" className="add-found">
          <h3>{p.read.title ?? p.domain}</h3>
          <p>
            {[p.read.brand, money(p.read.price, p.read.currency), p.read.color].filter(Boolean).join(", ") || p.domain}
            {p.read.note && <span>{p.read.note}</span>}
          </p>
          <span className="cat-seg" role="group" aria-label="Where it goes">
            {SHELVES.map((s) => (
              <button key={s} type="button" aria-pressed={shelf === s} onClick={() => setShelf(s)}>{SHELF_LABEL[s]}</button>
            ))}
          </span>
          <div className="add-fields">
            <select aria-label="Kind" className="look-pick" value={kind} onChange={(e) => { const k = e.target.value as ThingKind; setKind(k); setShelf(shelfFor(k)); }}>
              {THING_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
            <select aria-label="Want it or own it" className="look-pick" value={status} onChange={(e) => setStatus(e.target.value as "want" | "owned")}>
              <option value="want">I want it</option><option value="owned">It&apos;s mine</option>
            </select>
            <input aria-label="What it is" className="look-in look-wide" value={category} maxLength={80} placeholder="What it is, like floor lamp" onChange={(e) => setCategory(e.target.value)} />
          </div>
          <button type="button" data-testid="things-save" className="cat-go" disabled={busy} onClick={save}>
            {busy ? "Saving" : `Put it in ${SHELF_LABEL[shelf]}`}
          </button>
        </div>
      )}
      {error && <p role="alert" data-testid="things-error" className="text-danger">{error}</p>}
    </section>
  );
}
