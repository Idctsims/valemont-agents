"use client";

import { useEffect, useRef, useState, useTransition } from "react";

import { prepareUploads, registerUploads } from "@/app/(app)/lookbook/inspo/actions";
import { button } from "@/components/ui/button";
import { JPEG_QUALITY, MAX_BATCH, fitWithin } from "@/lib/fitlab/upload";
import { createClient } from "@/lib/supabase/client";

// Add screenshots (Fit Lab 6.1b, db/097): pick several from the camera roll,
// paste, or drop them. Each is resized here to a 1568 px long edge as a JPEG,
// uploaded straight to the private bucket with the owner's own session, then
// recorded; the worker reads it within about a minute and it shows below.

type Row = { name: string; state: "resizing" | "uploading" | "queued" | "failed"; error?: string };

async function toJpeg(file: File): Promise<{ blob: Blob; width: number; height: number }> {
  const bitmap = await createImageBitmap(file);
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", JPEG_QUALITY));
    if (!blob) throw new Error("couldn't encode");
    return { blob, width, height };
  } finally {
    bitmap.close();
  }
}

export function UploadScreenshots({ hint = null, attachPieceId }: { hint?: string | null; attachPieceId?: number }) {
  const input = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [over, setOver] = useState(false);
  // 6.5: images added while this is on are marked as style references.
  const [asReference, setAsReference] = useState(false);

  function patch(i: number, r: Partial<Row>) {
    setRows((prev) => prev.map((row, j) => (j === i ? { ...row, ...r } : row)));
  }

  function upload(list: File[]) {
    const files = list.filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) return;
    if (files.length > MAX_BATCH) {
      setError(`Add up to ${MAX_BATCH} at a time.`);
      return;
    }
    setError(null);
    setRows(files.map((f) => ({ name: f.name || "Pasted image", state: "resizing" })));
    start(async () => {
      const prep = await prepareUploads({ count: files.length });
      if (!prep.ok) {
        setError(prep.error);
        setRows([]);
        return;
      }
      const supabase = createClient();
      const done: { path: string; width: number; height: number; i: number }[] = [];
      for (let i = 0; i < files.length; i++) {
        try {
          const { blob, width, height } = await toJpeg(files[i]);
          patch(i, { state: "uploading" });
          const path = prep.paths[i];
          const up = await supabase.storage.from("fitlab").upload(path, blob, { contentType: "image/jpeg", upsert: false });
          if (up.error) throw new Error(up.error.message);
          done.push({ path, width, height, i });
        } catch (e) {
          patch(i, { state: "failed", error: e instanceof Error ? e.message : "Couldn't read that image." });
        }
      }
      if (done.length === 0) return;
      const reg = await registerUploads({ files: done.map(({ path, width, height }) => ({ path, width, height })), asReference: !attachPieceId && asReference, attachPieceId });
      if (!reg.ok) {
        setError(reg.error);
        for (const d of done) patch(d.i, { state: "failed", error: "Not recorded." });
        return;
      }
      for (const d of done) {
        const r = reg.results.find((x) => x.path === d.path);
        patch(d.i, r?.ok ? { state: "queued", error: r.error } : { state: "failed", error: r?.error ?? "Not recorded." });
      }
    });
  }

  // Paste a screenshot anywhere on the page (desktop).
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.some((f) => f.type.startsWith("image/"))) {
        e.preventDefault();
        upload(files);
      }
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
    // upload only reads stable setters and the action imports
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const LABEL: Record<Row["state"], string> = {
    resizing: "Preparing",
    uploading: "Uploading",
    queued: "Sent: finding items",
    failed: "Failed",
  };

  return (
    <section
      id="upload-screenshots"
      data-testid="upload-screenshots"
      aria-busy={busy}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); upload(Array.from(e.dataTransfer.files)); }}
      className={`mb-8 rounded-inner border-2 border-dashed p-5 sm:p-6 ${over ? "border-accent-ink bg-surface" : "border-border"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-2xl text-text">{attachPieceId ? "Add a screenshot of this piece" : "Add screenshots"}</h2>
          <p className="mt-1 text-sm text-text-muted">Pick up to {MAX_BATCH} from your camera roll. On a computer, paste or drop them here.</p>
          {hint && <p data-testid="upload-hint" className="mt-2 text-sm text-text">{hint}</p>}
          {!attachPieceId && <label className="tap mt-2 inline-flex items-center gap-2 text-sm text-text">
            <input type="checkbox" data-testid="upload-as-reference" checked={asReference}
                   onChange={(e) => setAsReference(e.target.checked)} className="size-5 accent-accent" />
            These are looks I want to wear (style references)
          </label>}
        </div>
        <button type="button" data-testid="upload-pick" className={button.primary} disabled={busy} onClick={() => input.current?.click()}>
          Add screenshots
        </button>
        <input ref={input} data-testid="upload-input" type="file" accept="image/*" multiple className="sr-only" tabIndex={-1}
               onChange={(e) => { upload(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
      </div>
      {rows.length > 0 && (
        <ul className="mt-4 border-t border-border" data-testid="upload-rows">
          {rows.map((r, i) => (
            <li key={i} data-testid="upload-row" data-state={r.state} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-3">
              <span className="min-w-0 truncate text-sm text-text">{r.name}</span>
              <span className={`text-sm ${r.state === "failed" ? "text-danger" : "text-text-muted"}`}>
                {LABEL[r.state]}{r.error ? `: ${r.error}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" data-testid="upload-error" className="mt-3 text-sm text-danger">{error}</p>}
    </section>
  );
}
