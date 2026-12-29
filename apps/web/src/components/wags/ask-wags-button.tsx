"use client";

import { useWags } from "./wags-provider";

/** Desktop: the rail's way into Wags. Opens the right-side panel. */
export function AskWagsButton() {
  const wags = useWags();
  return (
    <button
      type="button"
      onClick={() => wags.open()}
      aria-expanded={wags.isOpen}
      data-testid="rail-wags"
      className="tap flex w-full items-center gap-3 rounded-pill border border-border px-2 text-sm text-text transition-colors hover:border-accent hover:text-accent"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icons/pages/wags.svg" alt="" className="size-8 rounded-pill" />
      Ask Wags
    </button>
  );
}
