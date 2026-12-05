import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AskWagsFit } from "@/components/fitlab/ask-wags";
import { ColourPanel } from "@/components/fitlab/colour-panel";
import { FitControls } from "@/components/fitlab/fit-controls";
import { FitTable } from "@/components/fitlab/fit-table";
import { InspoCompare } from "@/components/fitlab/inspo-compare";
import { InspoPicker } from "@/components/fitlab/inspo-picker";
import { money } from "@/components/fitlab/piece-image";
import { button } from "@/components/ui/button";
import { LookbookHeader } from "@/components/fitlab/lookbook-header";
import { requireOwner } from "@/lib/auth";
import { latestColourCheck } from "@/lib/fitlab/colour-checks";
import { fitDetail } from "@/lib/fitlab/fits";
import { showTests } from "@/lib/fitlab/marker";
import { SLOT_LABEL, type Slot } from "@/lib/fitlab/match";

export const metadata: Metadata = { title: "Fit" };

// One fit (Fit Lab 6.3, db/099): a version's table (the latest, or ?v=), its
// pieces with the slot each filled when saved, its total, and every version.
// With an inspo (db/107) the table sits beside it, and any Inspo image can be
// picked to compare against.

const when = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" })
    .format(new Date(iso));

export default async function FitPage({ params, searchParams }: PageProps<"/lookbook/fits/[id]">) {
  await requireOwner();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  const v = Number(((await searchParams) as { v?: string }).v);
  const tests = await showTests();
  const d = await fitDetail(id, tests, Number.isInteger(v) ? v : undefined);
  if (!d) notFound();
  const colour = await latestColourCheck(id, d.shown.version, tests);
  const latest = d.shown.version === d.versions[0].version;
  const byId = new Map(d.pieces.map((p) => [p.id, p]));
  const total = money(d.shown.total, d.shown.currency);

  return (
    <>
      <LookbookHeader title={d.fit.name}
                  summary={[d.fit.occasion.join(", "), d.fit.season.join(", "), `version ${d.shown.version} of ${d.versions[0].version}`, d.fit.archived ? "archived" : null].filter(Boolean).join(" · ")}>
        <div className="flex flex-wrap items-center gap-2">
          {latest && <Link href={`/lookbook/fits/${id}/edit`} data-testid="fit-edit" className={button.primary}>Edit</Link>}
          <AskWagsFit label={d.fit.name} slug={String(id)} />
          <FitControls fitId={id} name={d.fit.name} archived={d.fit.archived} layout={d.shown.layout} pieces={d.pieces}
                       background={d.shown.background} inspoUrl={d.inspo?.url ?? null} />
        </div>
      </LookbookHeader>

      <div className={`flex flex-col gap-8 ${d.inspo ? "" : "lg:flex-row"}`}>
        <div className={d.inspo ? "w-full" :"w-full lg:max-w-xl lg:shrink-0"}>
          {!latest && (
            <p className="mb-3 text-sm text-text-muted">
              An earlier version. <Link href={`/lookbook/fits/${id}`} className="text-accent-ink underline">See the latest</Link>
            </p>
          )}
          <InspoCompare inspo={d.inspo} frameStyle={{ maxWidth: "min(36rem, calc(70svh * 4 / 5))" }}>
            <FitTable layout={d.shown.layout} pieces={d.pieces} background={d.shown.background} />
          </InspoCompare>
          <div className="mt-4">
            <InspoPicker fitId={id} currentId={d.fit.inspo_extraction_id} />
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-8 lg:flex-1">
          <section aria-labelledby="pieces-h">
            <h2 id="pieces-h" className="font-display text-2xl text-text">Pieces</h2>
            <ul data-testid="fit-pieces" className="mt-3 border-t border-border">
              {d.shown.layout.map((l, i) => {
                const p = byId.get(l.piece_id);
                return (
                  <li key={`${l.piece_id}-${i}`} className="flex items-baseline justify-between gap-3 border-b border-border py-3">
                    <Link href={`/lookbook/rack/${l.piece_id}`} className="min-w-0 truncate text-text">{p?.title ?? p?.category ?? "A piece"}</Link>
                    <span className="shrink-0 text-sm text-text-muted">{SLOT_LABEL[l.slot as Slot] ?? l.slot}</span>
                  </li>
                );
              })}
            </ul>
            <p data-testid="fit-total" className="mt-3 font-mono text-sm tabular-nums text-text">
              {total ? `Total ${total}` : "No total: a piece has no price, or the prices are in different currencies."}
            </p>
          </section>

          <ColourPanel layout={d.shown.layout} pieces={d.pieces} background={d.shown.background}
                       fitId={id} version={d.shown.version} initial={colour} />

          <section aria-labelledby="versions-h">
            <h2 id="versions-h" className="font-display text-2xl text-text">Versions</h2>
            <ul data-testid="fit-versions" className="mt-3 border-t border-border">
              {d.versions.map((x) => (
                <li key={x.version} className="border-b border-border">
                  <Link href={x.version === d.versions[0].version ? `/lookbook/fits/${id}` : `/lookbook/fits/${id}?v=${x.version}`}
                        aria-current={x.version === d.shown.version ? "page" : undefined}
                        className="flex justify-between gap-3 py-3 text-sm">
                    <span className={x.version === d.shown.version ? "text-accent-ink" : "text-text"}>Version {x.version}</span>
                    <span className="font-mono text-xs text-text-muted">{when(x.created_at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}
