"use client";

import Link from "next/link";
import { useState } from "react";

import { chip } from "@/components/ui/button";
import type { InspoImage } from "@/lib/fitlab/board";

// A fit beside the Inspo it is compared against (db/107; owner, Dec 4). On a
// wide screen the two sit side by side at the same size. On a phone one fills
// the frame at a time: Mine / Inspo switches between them, and holding "Hold
// to see the inspo" lays the inspo over the table until you let go. The
// table (`children`) stays mounted when hidden, so the board keeps working.

/** The inspo in a frame the table's shape (4:5), the whole image shown. */
export function InspoFrame({ inspo, className = "" }: { inspo: InspoImage; className?: string }) {
  return (
    <figure data-testid="inspo-frame" className={`relative aspect-4/5 w-full overflow-hidden rounded-inner bg-surface ${className}`}>
      {inspo.url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={inspo.url} alt="The inspo" draggable={false} className="absolute inset-0 h-full w-full select-none object-contain" />
      ) : (
        <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-text-muted">
          The inspo image couldn&apos;t be loaded. Reload the page.
        </p>
      )}
    </figure>
  );
}

export function InspoCompare({ inspo, children, frameStyle }: {
  inspo: InspoImage | null;
  children: React.ReactNode;
  /** The table's size limit, so the inspo matches it. */
  frameStyle?: React.CSSProperties;
}) {
  const [view, setView] = useState<"mine" | "inspo">("mine");
  const [peek, setPeek] = useState(false);
  if (!inspo) return <>{children}</>;
  const hold = (on: boolean) => () => setPeek(on);

  return (
    <div data-testid="inspo-compare" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Show" className="flex gap-2 lg:hidden">
          <button type="button" data-testid="compare-mine" aria-pressed={view === "mine"} className={chip(view === "mine")}
                  onClick={() => setView("mine")}>Mine</button>
          <button type="button" data-testid="compare-inspo" aria-pressed={view === "inspo"} className={chip(view === "inspo")}
                  onClick={() => setView("inspo")}>Inspo</button>
        </div>
        <Link href={`/lookbook/inspo/${inspo.id}`} className="tap inline-flex items-center text-sm text-accent-ink underline underline-offset-4">
          Inspired by this look
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className={`${view === "inspo" ? "" : "hidden"} mx-auto w-full lg:block`} style={frameStyle}>
          <InspoFrame inspo={inspo} />
        </div>
        <div className={`${view === "mine" ? "" : "hidden"} relative mx-auto w-full lg:block`} style={frameStyle}>
          {children}
          {peek && (
            <div data-testid="inspo-peek" className="pointer-events-none absolute inset-0 lg:hidden" style={{ zIndex: 200 }}>
              <InspoFrame inspo={inspo} className="h-full" />
            </div>
          )}
        </div>
      </div>

      {view === "mine" && (
        <button type="button" data-testid="inspo-hold" aria-pressed={peek}
                className="tap inline-flex select-none items-center justify-center rounded-pill border border-border px-4 text-sm font-semibold text-text lg:hidden"
                onPointerDown={hold(true)} onPointerUp={hold(false)} onPointerLeave={hold(false)} onPointerCancel={hold(false)}
                onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); setPeek(true); } }}
                onKeyUp={hold(false)} onBlur={hold(false)} onContextMenu={(e) => e.preventDefault()}>
          Hold to see the inspo
        </button>
      )}
    </div>
  );
}
