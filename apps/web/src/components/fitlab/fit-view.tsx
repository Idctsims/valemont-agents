import Link from "next/link";

import { cap, type InspoImage } from "@/lib/fitlab/board";
import type { BoardPiece, FitSummary, FitVersion } from "@/lib/fitlab/fits";
import { SLOT_LABEL, type Slot } from "@/lib/fitlab/match";
import { Fold } from "@/components/ui/fold";

import { AskWagsFit } from "./ask-wags";
import { ColourPanel, type InitialCheck } from "./colour-panel";
import { FitControls } from "./fit-controls";
import { Bed, FitTable } from "./fit-table";
import { InspoCompare } from "./inspo-compare";
import { InspoPicker } from "./inspo-picker";
import { PieceCut } from "./piece-cut";
import { money } from "./piece-image";

// One fit (Fit Lab 6.3, db/099; the bed since the redesign): a version (the
// latest, or ?v=), its pieces, whether the colors work, and every version.
// With an inspo (db/107) the bed sits beside it.

const when = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" })
    .format(new Date(iso));

export function FitView({ fit, shown, versions, pieces, inspo, colour }: {
  fit: Omit<FitSummary, "latest">; shown: FitVersion; versions: FitVersion[]; pieces: BoardPiece[]; inspo: InspoImage | null; colour: InitialCheck;
}) {
  const id = fit.id;
  const newest = versions[0].version;
  const latest = shown.version === newest;
  const byId = new Map(pieces.map((p) => [p.id, p]));
  const total = money(shown.total, shown.currency);
  const facts = [...fit.occasion.map(cap), ...fit.season.map((s) => (s === "any" ? "Any season" : cap(s))),
    total && `${total} head to toe`, fit.archived && "Put away"].filter((x): x is string => !!x);
  return (
    <div className="fits">
      <div className="look-head"><h1>{fit.name}</h1></div>
      {!latest && (
        <p className="mt-2 text-base text-text-muted">
          How it was in version {shown.version}. <Link href={`/lookbook/fits/${id}`} className="text-accent-ink underline underline-offset-4">See the latest</Link>
        </p>
      )}
      <div className={inspo ? "fit-both" : "fit-split"}>
        <div className="min-w-0">
          <InspoCompare inspo={inspo}>
            <Bed><FitTable layout={shown.layout} pieces={pieces} background={shown.background} /></Bed>
          </InspoCompare>
        </div>
        <div className="flex min-w-0 flex-col gap-7">
          <div>
            {facts.length > 0 && <p className="fit-facts">{facts.map((x) => <span key={x}>{x}</span>)}</p>}
            <div className="look-acts mt-4">
              {latest && <Link href={`/lookbook/fits/${id}/edit`} data-testid="fit-edit" className="look-go">Change it</Link>}
              <InspoPicker fitId={id} currentId={fit.inspo_extraction_id} />
              <FitControls fitId={id} name={fit.name} archived={fit.archived} layout={shown.layout} pieces={pieces}
                           background={shown.background} inspoUrl={inspo?.url ?? null} />
            </div>
          </div>

          <section aria-labelledby="pieces-h">
            <h2 id="pieces-h" className="font-display text-3xl">What&rsquo;s in it</h2>
            <ul data-testid="fit-pieces" className="look-row fit-pieces">
              {shown.layout.map((l, i) => {
                const p = byId.get(l.piece_id);
                return (
                  <li key={`${l.piece_id}-${i}`}>
                    <Link href={`/lookbook/rack/${l.piece_id}`} className="hunt">
                      <span>{p && <PieceCut piece={p} />}</span>
                      <b>{p?.title ?? p?.category ?? "A piece"}</b>
                      {(p && money(p.price, p.currency)) ?? SLOT_LABEL[l.slot as Slot] ?? l.slot}
                    </Link>
                  </li>
                );
              })}
            </ul>
            {!total && <p data-testid="fit-total" className="mt-2 text-sm text-text-muted">No total yet: a piece has no price, or the prices are in different currencies.</p>}
          </section>

          <ColourPanel layout={shown.layout} pieces={pieces} fitId={id} version={shown.version} initial={colour} />

          <Fold label="Versions" count={versions.length} defaultOpen testId="fit-versions">
              {versions.map((x) => (
                <li key={x.version}>
                  <Link href={x.version === newest ? `/lookbook/fits/${id}` : `/lookbook/fits/${id}?v=${x.version}`}
                        aria-current={x.version === shown.version ? "page" : undefined}
                        className={`tap flex items-center justify-between gap-3 text-base ${x.version === shown.version ? "font-semibold" : ""}`}>
                    <span>Version {x.version}</span><span className="text-sm font-normal text-text-muted">{when(x.created_at)}</span>
                  </Link>
                </li>
              ))}
          </Fold>
          <div><AskWagsFit label={fit.name} slug={String(id)} /></div>
        </div>
      </div>
    </div>
  );
}
