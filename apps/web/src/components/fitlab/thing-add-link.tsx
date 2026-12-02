"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { readLink, type LinkPreview } from "@/app/(app)/lookbook/rack/actions";
import { saveThingLink } from "@/app/(app)/lookbook/things/actions";
import { button, chip } from "@/components/ui/button";
import { SHELF_LABEL, SHELVES, THING_KINDS, shelfFor, type Shelf, type ThingKind } from "@/lib/fitlab/things-kinds";

import { money } from "./piece-image";

// Add a shop link to Spaces & Gear (db/101): read like the Rack's (title,
// brand, price, photos), then kept on a shelf. A Find result's Save opens this
// with the link filled in and the item's kind and shelf chosen.

const field =
  "tap w-full rounded-inner border border-border bg-surface-2 px-3 text-base text-text placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-accent";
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
    <section id="link-form" data-testid="things-add-link" aria-busy={busy} className="mb-8 rounded-inner border border-border bg-surface p-5 sm:p-6">
      <h2 className="font-display text-2xl text-text">Add a link</h2>
      <p className="mt-1 text-sm text-text-muted">A product page for something that isn&apos;t clothing: a lamp, a chair, a speaker.</p>
      <form onSubmit={read} className="mt-4 flex flex-col gap-3 sm:flex-row">
        <label className="flex-1">
          <span className="sr-only">Link</span>
          <input data-testid="things-url" className={field} inputMode="url" placeholder="https://" value={url}
                 onChange={(e) => { setUrl(e.target.value); setPreview(null); }} />
        </label>
        <button type="submit" data-testid="things-read" className={button.primary} disabled={busy || !url.trim()}>
          {busy && !preview ? "Reading" : "Read it"}
        </button>
      </form>
      {preview?.kind === "inspo" && <p className="mt-4 text-sm text-text">That&apos;s a Pinterest pin: it went to Inspo, where its items show within a minute.</p>}
      {p && (
        <div data-testid="things-preview" className="mt-5 flex flex-col gap-4 border-t border-border pt-4">
          <div>
            <p className="text-lg text-text">{p.read.title ?? p.domain}</p>
            <p className="text-sm text-text-muted">{[p.read.brand, money(p.read.price, p.read.currency), p.read.color].filter(Boolean).join(", ") || p.domain}</p>
            {p.read.note && <p className="mt-1 text-xs text-text-muted">{p.read.note}</p>}
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Shelf">
            {SHELVES.map((s) => (
              <button key={s} type="button" aria-pressed={shelf === s} className={chip(shelf === s)} onClick={() => setShelf(s)}>{SHELF_LABEL[s]}</button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1.5"><span className="text-sm text-text">Kind</span>
              <select className={field} value={kind} onChange={(e) => { const k = e.target.value as ThingKind; setKind(k); setShelf(shelfFor(k)); }}>
                {THING_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1.5"><span className="text-sm text-text">What it is</span>
              <input className={field} value={category} maxLength={80} placeholder="e.g. floor lamp" onChange={(e) => setCategory(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1.5"><span className="text-sm text-text">Want or own</span>
              <select className={field} value={status} onChange={(e) => setStatus(e.target.value as "want" | "owned")}>
                <option value="want">Want</option><option value="owned">Own it</option>
              </select>
            </label>
          </div>
          <div>
            <button type="button" data-testid="things-save" className={button.primary} disabled={busy} onClick={save}>
              {busy ? "Saving" : `Save to ${SHELF_LABEL[shelf]}`}
            </button>
          </div>
        </div>
      )}
      {error && <p role="alert" data-testid="things-error" className="mt-3 text-sm text-danger">{error}</p>}
    </section>
  );
}
