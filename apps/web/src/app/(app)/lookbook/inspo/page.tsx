import type { Metadata } from "next";
import Link from "next/link";

import { UploadScreenshots } from "@/components/fitlab/upload-screenshots";
import { PageHeader } from "@/components/ui/page-header";
import { requireOwner } from "@/lib/auth";
import { referenceExtractionIds } from "@/lib/fitlab/builds";
import { recentExtractions, recentSends } from "@/lib/fitlab/data";
import { showTests } from "@/lib/fitlab/marker";

export const metadata: Metadata = { title: "Inspo" };

// Every screenshot added here (6.1b, db/097) or shared through the optional
// Shortcut (6.1, db/096) and what was found in it, newest first. Images still
// being read, stuck or failed are listed first with their status.

function when(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });
}

export default async function InspoPage() {
  await requireOwner();
  const tests = await showTests();
  const [done, sends, refs] = await Promise.all([recentExtractions(tests), recentSends(tests), referenceExtractionIds(tests)]);
  const pending = sends.filter((s) => s.kind === "image" && (s.status === "queued" || s.status === "stuck" || s.status === "failed"));
  return (
    <>
      <PageHeader
        label="Fit Lab"
        title="Inspo"
        summary="Add screenshots and every item in them is found and boxed here, clothes or anything else."
      />
      <UploadScreenshots />
      {pending.length > 0 && (
        <ul className="mb-8 border-t border-border" data-testid="inspo-pending">
          {pending.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-3">
              <span className="text-sm text-text">Image added {when(s.received_at)}</span>
              <span className={`text-sm ${s.status === "queued" ? "text-text-muted" : "text-danger"}`}>
                {s.status === "queued" ? "Finding items" : `${s.status === "stuck" ? "Stuck" : "Failed"}: ${s.reason ?? "unknown"}`}
              </span>
            </li>
          ))}
        </ul>
      )}
      {done.length === 0 ? (
        <p className="text-sm text-text-muted">Nothing yet. Add a screenshot above.</p>
      ) : (
        <ul className="border-t border-border" data-testid="inspo-list">
          {done.map((e) => (
            <li key={e.id} className="border-b border-border">
              <Link href={`/lookbook/inspo/${e.id}`} data-testid="inspo-row"
                    className="tap flex flex-col gap-1 py-4 transition-colors hover:bg-surface-2">
                <span className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="flex items-baseline gap-2 text-base text-text">
                    {e.item_count === 1 ? "1 item" : `${e.item_count} items`}
                    {refs.has(e.id) && <span data-testid="inspo-ref" className="label-mono text-accent">Reference</span>}
                  </span>
                  <span className="font-mono text-xs text-text-muted">{when(e.created_at)}</span>
                </span>
                {e.categories.length > 0 && <span className="truncate text-sm text-text-muted">{e.categories.join(", ")}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
