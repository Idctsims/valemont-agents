import type { Metadata } from "next";
import Link from "next/link";

import { InboxTokens } from "@/components/fitlab/inbox-tokens";
import { PageHeader } from "@/components/ui/page-header";
import { requireOwner } from "@/lib/auth";
import { inboxTokens, recentSends, type SendRow } from "@/lib/fitlab/data";
import { showTests } from "@/lib/fitlab/marker";

export const metadata: Metadata = { title: "Shortcut inbox" };

// The iOS Shortcut's tokens and what it has sent (Fit Lab Phase 6.1, db/096;
// docs/fitlab_shortcut.md). Reads through RLS; tokens are created and revoked
// through the owner's session (actions.ts).

const STATUS: Record<SendRow["status"], string> = {
  queued: "Finding items",
  stuck: "Stuck",
  detected: "Items found",
  waiting_ingest: "Saved: waiting for Fit Lab ingest",
  failed: "Failed",
};
const KIND: Record<SendRow["kind"], string> = { image: "Image", url: "Link", page: "Safari page" };

export default async function InboxPage() {
  await requireOwner();
  const tests = await showTests();
  const [tokens, sends] = await Promise.all([inboxTokens(), recentSends(tests)]);
  const origin = process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "";
  return (
    <>
      <PageHeader
        label="Settings"
        title="Shortcut inbox"
        summary="Share a screenshot, a photo, a link or a Safari product page to Send to Valemont on your iPhone. Images are searched for items; links wait for Fit Lab's ingest."
      />
      <div className="grid gap-10 lg:grid-cols-2">
        <InboxTokens tokens={tokens} endpoint={`${origin}/api/inbox`} />
        <section>
          <h2 className="label-mono mb-3 text-text-muted">Recent sends</h2>
          {sends.length === 0 ? (
            <p className="text-sm text-text-muted">Nothing sent yet. Share an image to the Shortcut to start.</p>
          ) : (
            <ul className="border-t border-border" data-testid="sends">
              {sends.map((s) => (
                <li key={s.id} data-testid="send-row" data-status={s.status} className="border-b border-border py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-base text-text">{s.source === "app" ? "Upload" : KIND[s.kind]}</span>
                    <span className={`text-sm ${s.status === "failed" || s.status === "stuck" ? "text-danger" : "text-text-muted"}`}>{STATUS[s.status]}</span>
                  </div>
                  {s.url && <p className="mt-1 truncate font-mono text-xs text-text-muted">{s.url}</p>}
                  {s.reason && <p className="mt-1 text-sm text-text-muted">{s.reason}</p>}
                  {s.extraction_id && (
                    <Link href={`/lookbook/inspo/${s.extraction_id}`} className="tap mt-1 inline-flex items-center text-sm text-accent underline underline-offset-4">
                      Open the items
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-6 text-sm text-text-muted">
            Setting up the Shortcut: see the guide in the repo, docs/fitlab_shortcut.md.
          </p>
        </section>
      </div>
    </>
  );
}
