"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { chooseRow } from "@/app/(app)/lookbook/build/actions";
import { readLink, saveLink, type LinkPreview } from "@/app/(app)/lookbook/rack/actions";
import { button } from "@/components/ui/button";
import { SLOTS, SLOT_LABEL, type Slot } from "@/lib/fitlab/match";

import { money } from "./piece-image";

// Paste a link (Fit Lab 6.2). A product link is read first, and nothing is
// saved until the owner confirms its slot; a Pinterest link goes to Inspo at
// once (owner, Q3). A site that blocks servers says so, and suggests a
// screenshot, which works everywhere.

const field =
  "tap w-full rounded-inner border border-border bg-surface-2 px-3 text-base text-text placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-accent";
type Kind = "clothing" | "footwear" | "accessory";
const STEP: Record<string, string> = {
  shopify: "Read from the store's product data",
  jsonld: "Read from the page's product data",
  availability_map: "Read from the page's size list",
  og: "Read from the page's preview tags",
  blocked: "Blocked",
};

/** 6.5: a finder result saved from a Build row goes back to that row as its choice. */
export type ForBuild = { build: number; item: number; slot: Slot; kind: Kind; category: string };

export function RackAddLink({ initialUrl = "", forBuild = null }: { initialUrl?: string; forBuild?: ForBuild | null }) {
  const router = useRouter();
  const [url, setUrl] = useState(initialUrl);
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [slot, setSlot] = useState<Slot>(forBuild?.slot ?? "top");
  const [kind, setKind] = useState<Kind>(forBuild?.kind ?? "clothing");
  const [category, setCategory] = useState(forBuild?.category ?? "");
  const [status, setStatus] = useState<"want" | "owned">("want");
  // The redesign: the form opens on a tap, or already open with a link handed over.
  const [open, setOpen] = useState(!!initialUrl || !!forBuild);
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
  if (!open) {
    return (
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <button type="button" data-testid="rack-add-open" className={button.primary} onClick={() => setOpen(true)}>Add a link</button>
        <span className="text-sm text-text-muted">A product page or a Pinterest pin.</span>
      </div>
    );
  }
  return (
    <section data-testid="rack-add-link" aria-busy={busy} className="mb-8 rounded-inner border border-border bg-surface p-5 sm:p-6">
      <h2 className="font-display text-2xl text-text">Add a link</h2>
      <p className="mt-1 text-sm text-text-muted">A product page, or a Pinterest pin. For a site that blocks this, add a screenshot in Inspo instead.</p>
      {forBuild && (
        <p data-testid="rack-for-build" className="mt-2 text-sm text-text">
          This goes back to your build as the {forBuild.category} ({SLOT_LABEL[forBuild.slot]}).{" "}
          <Link href={`/lookbook/build/${forBuild.build}`} className="text-accent-ink underline underline-offset-4">Back to the build</Link>
        </p>
      )}
      <form onSubmit={read} className="mt-4 flex flex-col gap-3 sm:flex-row">
        <label className="flex-1">
          <span className="sr-only">Link</span>
          <input data-testid="rack-url" className={field} inputMode="url" placeholder="https://" value={url}
                 onChange={(e) => { setUrl(e.target.value); setPreview(null); }} />
        </label>
        <button type="submit" data-testid="rack-read" className={button.primary} disabled={busy || !url.trim()}>
          {busy && !preview ? "Reading" : "Read it"}
        </button>
      </form>

      {preview?.kind === "inspo" && (
        <p data-testid="rack-pin-added" className="mt-4 text-sm text-text">
          Added the pin to Inspo; its items show there within a minute.{" "}
          <Link href="/lookbook/inspo" className="text-accent-ink underline underline-offset-4">Open Inspo</Link>
        </p>
      )}

      {p && (
        <div data-testid="rack-preview" data-step={p.read.step} className="mt-5 flex flex-col gap-4 border-t border-border pt-4">
          <div>
            <p className="text-lg text-text">{p.read.title ?? p.domain}</p>
            <p className="text-sm text-text-muted">
              {[p.read.brand, money(p.read.price, p.read.currency), p.read.color].filter(Boolean).join(", ") || p.domain}
            </p>
            <p className={`mt-1 text-xs ${p.read.step === "blocked" ? "text-danger" : "text-text-muted"}`}>
              {STEP[p.read.step] ?? p.read.step}
              {p.read.images.length ? `; ${Math.min(p.read.images.length, 4)} image${p.read.images.length > 1 ? "s" : ""} to save` : ""}
              {p.read.note ? `. ${p.read.note}` : ""}
            </p>
            {p.read.sizes.length > 0 && (
              <p className="mt-2 font-mono text-xs text-text-muted">
                Sizes: {p.read.sizes.map((s) => `${s.label}${s.available === false ? " (sold out)" : ""}`).join(", ")}
              </p>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="flex flex-col gap-1.5"><span className="text-sm text-text">Slot</span>
              <select data-testid="rack-slot" className={field} value={slot} disabled={!!forBuild} onChange={(e) => setSlot(e.target.value as Slot)}>
                {SLOTS.map((s) => <option key={s} value={s}>{SLOT_LABEL[s]}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1.5"><span className="text-sm text-text">Kind</span>
              <select className={field} value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
                <option value="clothing">Clothing</option><option value="footwear">Footwear</option><option value="accessory">Accessory</option>
              </select>
            </label>
            <label className="flex flex-col gap-1.5"><span className="text-sm text-text">What it is</span>
              <input className={field} value={category} maxLength={80} placeholder="e.g. hoodie" onChange={(e) => setCategory(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1.5"><span className="text-sm text-text">Want or own</span>
              <select data-testid="rack-status" className={field} value={status} onChange={(e) => setStatus(e.target.value as "want" | "owned")}>
                <option value="want">Want</option><option value="owned">Own it</option>
              </select>
            </label>
          </div>
          <div>
            <button type="button" data-testid="rack-save" className={button.primary} disabled={busy} onClick={save}>
              {busy ? "Saving" : forBuild ? "Save to Rack and the build" : "Save to Rack"}
            </button>
          </div>
        </div>
      )}
      {error && <p role="alert" data-testid="rack-error" className="mt-3 text-sm text-danger">{error}</p>}
    </section>
  );
}
