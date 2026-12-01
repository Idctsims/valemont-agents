"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { buildFromReference } from "@/app/(app)/lookbook/build/actions";
import { markReference } from "@/app/(app)/lookbook/inspo/actions";
import { button } from "@/components/ui/button";

// On an Inspo image (Fit Lab 6.5): mark it as a style reference, and build a
// fit from it. The page exists only once detection has landed, so there is
// nothing to wait for here; images still being read show on the Inspo list.

export function ReferenceActions({ extractionId, inboxItemId, isRef, latestBuild, buildable }: {
  extractionId: number; inboxItemId: number | null; isRef: boolean; latestBuild: number | null; buildable: number;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, run] = useTransition();

  function toggle() {
    if (inboxItemId === null) return;
    run(async () => {
      setError(null);
      const res = await markReference({ inboxItemId, on: !isRef });
      if (!res.ok) setError(res.error);
    });
  }

  function build() {
    run(async () => {
      setError(null);
      const res = await buildFromReference({ extractionId });
      if (!res.ok) return setError(res.error);
      router.push(`/lookbook/build/${res.buildId}`);
    });
  }

  return (
    <section data-testid="reference-actions" aria-busy={busy} className="mb-6 flex flex-col gap-3 rounded-inner border border-border bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        {buildable > 0 ? (
          latestBuild ? (
            <Link href={`/lookbook/build/${latestBuild}`} data-testid="build-open" className={button.primary}>Open the fit built from this</Link>
          ) : (
            <button type="button" data-testid="build-from-this" className={button.primary} disabled={busy} onClick={build}>
              {busy ? "Matching to your Rack" : "Build a fit from this"}
            </button>
          )
        ) : (
          <p data-testid="build-none" className="text-sm text-text-muted">No clothing in this image to build from.</p>
        )}
        {inboxItemId !== null && (
          <button type="button" data-testid="reference-toggle" aria-pressed={isRef} className={button.secondary} disabled={busy} onClick={toggle}>
            {isRef ? "Style reference: on" : "Use as a style reference"}
          </button>
        )}
      </div>
      <p className="text-sm text-text-muted">
        {isRef ? "This look feeds your Style DNA." : "Mark the looks you want to wear, and Style DNA learns from them."}
      </p>
      {error && <p role="alert" data-testid="reference-error" className="text-sm text-danger">{error}</p>}
    </section>
  );
}
