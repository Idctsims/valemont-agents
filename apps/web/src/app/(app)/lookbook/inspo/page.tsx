import type { Metadata } from "next";
import Link from "next/link";

import { UploadScreenshots } from "@/components/fitlab/upload-screenshots";
import { LookbookHeader } from "@/components/fitlab/lookbook-header";
import { requireOwner } from "@/lib/auth";
import { referenceExtractionIds } from "@/lib/fitlab/builds";
import { pieceUploadItemIds, recentExtractions, recentSends } from "@/lib/fitlab/data";
import { showTests } from "@/lib/fitlab/marker";

export const metadata: Metadata = { title: "Inspo" };

// Every screenshot added here (6.1b, db/097) or shared through the optional
// Shortcut (6.1, db/096) and what was found in it, newest first. Images still
// being read, stuck or failed are listed first with their status.

function day(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" });
}

function when(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });
}

// Arriving from Add a screenshot (the Rack, Spaces & Gear): what happens next, in a line.
const HINT: Record<string, string> = {
  rack: "A screenshot of a product page or an outfit works. Once it's read (about a minute), open it below, tap the piece and Save to Rack.",
  things: "Once it's read (about a minute), open it below, tap the lamp, chair or gadget and save it to Spaces or Gear.",
};

export default async function InspoPage({ searchParams }: PageProps<"/lookbook/inspo">) {
  await requireOwner();
  const from = ((await searchParams) as { from?: string }).from;
  const tests = await showTests();
  // A Rack piece's own screenshots are product photos, not looks: they live on
  // the piece's page, never here (owner, Dec 2).
  const hide = await pieceUploadItemIds(tests);
  const [done, sends, refs] = await Promise.all([recentExtractions(tests, 30, hide), recentSends(tests, 20, hide), referenceExtractionIds(tests)]);
  const pending = sends.filter((s) => s.kind === "image" && (s.status === "queued" || s.status === "stuck" || s.status === "failed"));
  return (
    <>
      <LookbookHeader title="Inspo"
                      summary="Screenshots of looks you like. Every item in them is found and boxed; the looks you mark feed your Style DNA." />
      <UploadScreenshots hint={from && HINT[from] ? HINT[from] : null} />
      {pending.length === 0 && done.length === 0 ? (
        <p className="text-sm text-text-muted">Nothing yet. Add a screenshot above.</p>
      ) : (
        <ul data-testid="inspo-list" className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {pending.map((s) => (
            <li key={`p${s.id}`} data-testid="inspo-pending" className="flex min-w-0 flex-col gap-1.5">
              <span className="bg-surface-2 relative flex aspect-9/14 items-end rounded-inner p-2">
                <span className={`w-full rounded-tile bg-bg px-2 py-2 text-center font-mono text-xs ${s.status === "queued" ? "text-text" : "text-danger"}`}>
                  {s.status === "queued" ? "Finding items" : s.status === "stuck" ? "Stuck" : "Failed"}
                </span>
              </span>
              <span className="text-sm text-text-muted">{s.status === "queued" ? `Added ${when(s.received_at)}` : s.reason ?? "unknown"}</span>
            </li>
          ))}
          {done.map((e) => (
            <li key={e.id} className="min-w-0">
              <Link href={`/lookbook/inspo/${e.id}`} data-testid="inspo-row" className="group flex flex-col gap-1.5">
                <span className="relative block aspect-9/14 overflow-hidden rounded-inner bg-surface-2">
                  {e.imageUrl ? (
                    // A signed, private, 10-minute link from our own bucket: next/image can't optimize it.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={e.imageUrl} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" />
                  ) : (
                    <span className="bg-surface-2 absolute inset-0" />
                  )}
                  {refs.has(e.id) && (
                    <span data-testid="inspo-ref" className="absolute left-2 top-2 rounded-tag bg-accent px-1.5 py-0.5 font-mono text-xs text-on-accent">Reference</span>
                  )}
                </span>
                <span className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="text-text group-hover:underline">{e.item_count === 1 ? "1 item" : `${e.item_count} items`}</span>
                  <span className="font-mono text-xs text-text-muted">{day(e.created_at)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
