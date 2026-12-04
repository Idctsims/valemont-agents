"use client";

import { useEffect, useState } from "react";

import { markNotPlaced, markPlaced, pollKalshiLink, requestKalshiLink } from "@/app/(app)/betting/parlays/actions";
import type { ActionResult } from "@/lib/action-result";
import { canAsk, legKalshiUrl, placedText, type KalshiLink, type Placement } from "@/lib/betting/kalshi-link";
import type { ParlayDetails } from "@/lib/betting/parlay-data";
import { splitLabel } from "@/lib/betting/parlays";

// Opening a ticket on Kalshi (db/104; docs/superpowers/specs/2026-12-03-
// kalshi-combo-link-design.md §5). "Get Kalshi link" asks the worker to find
// or create the combo, then opens its page as a plain link (a tab opened after
// a wait would be blocked). The leg checklist is always there, so the ticket
// can be built by hand. "I placed this on Kalshi" is the owner's own record
// (stake and payout if it hits, both optional); once placed, the checklist
// and the link fold away. Nothing here bets: the owner buys on Kalshi, or not.

const POLL_MS = 2000;
const GIVE_UP_MS = 60_000;

type Phase =
  | { kind: "idle" }
  | { kind: "asking" }
  | { kind: "polling"; id: number; since: number }
  | { kind: "slow"; id: number }
  | { kind: "error"; message: string };

/** How a ticket asks for its link: a parlay's commitment, or a payout ticket's place in its answer. */
type AskLink = () => Promise<ActionResult<{ link: KalshiLink }>>;

function useKalshiLink(request: AskLink, initial: KalshiLink | null) {
  const [link, setLink] = useState<KalshiLink | null>(initial);
  const [phase, setPhase] = useState<Phase>(() =>
    initial?.status === "queued" ? { kind: "polling", id: initial.id, since: Date.now() } : { kind: "idle" });

  const polling = phase.kind === "polling" ? phase : null;
  useEffect(() => {
    if (!polling) return;
    let stop = false;
    const poll = async () => {
      while (!stop) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        if (stop) return;
        const res = await pollKalshiLink(polling.id);
        if (stop) return;
        if (!res.ok) { setPhase({ kind: "error", message: res.error }); return; }
        setLink(res.link);
        if (res.link.status !== "queued") { setPhase({ kind: "idle" }); return; }
        if (Date.now() - polling.since > GIVE_UP_MS) { setPhase({ kind: "slow", id: polling.id }); return; }
      }
    };
    void poll();
    return () => { stop = true; };
  }, [polling]);

  const ask = async () => {
    setPhase({ kind: "asking" });
    const res = await request();
    if (!res.ok) { setPhase({ kind: "error", message: res.error }); return; }
    setLink(res.link);
    setPhase(res.link.status === "queued" ? { kind: "polling", id: res.link.id, since: Date.now() } : { kind: "idle" });
  };
  const checkAgain = (id: number) => setPhase({ kind: "polling", id, since: Date.now() });
  return { link, phase, ask, checkAgain };
}

export function LinkButton({ request, initial }: { request: AskLink; initial: KalshiLink | null }) {
  const { link, phase, ask, checkAgain } = useKalshiLink(request, initial);
  const primary = "tap inline-flex w-full items-center justify-center rounded-inner bg-accent px-4 font-semibold text-on-accent";

  if (link?.status === "answered" && link.url) {
    return (
      <a href={link.url} target="_blank" rel="noopener noreferrer" data-testid="kalshi-open" className={primary}>
        Open on Kalshi ↗
      </a>
    );
  }
  if (phase.kind === "asking" || phase.kind === "polling") {
    return <p data-testid="kalshi-finding" aria-busy="true" className="py-2 text-center text-sm text-text-muted">Finding the combo on Kalshi…</p>;
  }
  if (phase.kind === "slow") {
    return (
      <div data-testid="kalshi-slow" className="text-sm text-text-muted">
        <p>Kalshi hasn&apos;t answered yet. The worker may be busy.</p>
        <button type="button" onClick={() => checkAgain(phase.id)} className="tap font-semibold text-accent-ink">Check again</button>
      </div>
    );
  }
  const reason = phase.kind === "error" ? phase.message
    : link && (link.status === "refused" || link.status === "failed") ? link.reason ?? "" : null;
  const again = canAsk(link) || phase.kind === "error";
  return (
    <div>
      {reason !== null && <p role="alert" data-testid="kalshi-reason" className="mb-2 text-sm text-danger">{reason}</p>}
      {again && (
        <button type="button" onClick={ask} data-testid="kalshi-get" className={primary}>
          {link || phase.kind === "error" ? "Try again" : "Get Kalshi link"}
        </button>
      )}
    </div>
  );
}

/** A leg as the checklist needs it: market, side, the words to show and its Kalshi event. */
export type ChecklistLeg = { m: string; side: "yes" | "no"; label?: string | null; e?: string | null };

export function Checklist({ legs, title = "Or build it on Kalshi leg by leg" }: { legs: ChecklistLeg[]; title?: string }) {
  return (
    <div className="mt-4" data-testid="kalshi-checklist">
      <h3 className="label-mono text-text-muted">{title}</h3>
      <ol className="mt-1">
        {legs.map((l) => {
          const [label] = splitLabel(l.label ?? l.m);
          return (
            <li key={`${l.m}-${l.side}`} data-testid="kalshi-leg" className="flex items-center gap-3 border-b border-border py-2">
              <span className={`label-mono w-9 shrink-0 rounded-tile px-1.5 text-center ${
                l.side === "yes" ? "bg-hit-fill text-hit" : "bg-danger-fill text-danger"}`}>{l.side.toUpperCase()}</span>
              <span className="min-w-0 flex-1 text-sm text-text">{label}</span>
              {l.e && (
                <a href={legKalshiUrl(l.e)} target="_blank" rel="noopener noreferrer"
                   aria-label={`${label} on Kalshi`} className="tap shrink-0 text-sm font-semibold text-accent-ink">
                  Kalshi ↗
                </a>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function PlaceForm({ ticketId, onSaved, onCancel }: {
  ticketId: number; onSaved: (p: Placement) => void; onCancel: () => void;
}) {
  const [stake, setStake] = useState("");
  const [payout, setPayout] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = "min-h-11 w-full min-w-0 rounded-inner border border-border bg-surface px-3 font-mono text-base text-text";

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await markPlaced(ticketId, stake, payout);
    setBusy(false);
    if (!res.ok) { setError(res.error); return; }
    onSaved(res.placement);
  };

  return (
    <form onSubmit={save} aria-busy={busy} data-testid="kalshi-place-form" className="mt-3 grid grid-cols-2 gap-3">
      <label className="flex flex-col gap-1 text-sm text-text-muted">
        Stake $
        <input inputMode="decimal" value={stake} onChange={(e) => setStake(e.target.value)} data-testid="kalshi-stake"
               className={field} />
      </label>
      <label className="flex flex-col gap-1 text-sm text-text-muted">
        Payout if it hits $
        <input inputMode="decimal" value={payout} onChange={(e) => setPayout(e.target.value)} data-testid="kalshi-payout"
               className={field} />
      </label>
      <p className="col-span-2 text-xs text-text-muted">Both optional: what Kalshi showed when you bought, the payout with the stake in it.</p>
      {error && <p role="alert" data-testid="kalshi-place-error" className="col-span-2 text-sm text-danger">{error}</p>}
      <button type="submit" disabled={busy} data-testid="kalshi-place-save"
              className="tap rounded-inner bg-accent px-4 font-semibold text-on-accent">Save</button>
      <button type="button" onClick={onCancel} className="tap rounded-inner border border-border px-4 font-semibold text-text">
        Cancel
      </button>
    </form>
  );
}

export function KalshiPanel({ ticketId, legs, link, placement: initial, onPlaced }: {
  ticketId: number;
  legs: ParlayDetails["legs"];
  link: KalshiLink | null;
  placement: Placement | null;
  onPlaced?: (id: number, placed: boolean) => void;
}) {
  const [placement, setPlacement] = useState<Placement | null>(initial);
  const [form, setForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const undo = async () => {
    setBusy(true);
    setError(null);
    const res = await markNotPlaced(ticketId);
    setBusy(false);
    if (!res.ok) { setError(res.error); return; }
    setPlacement(null);
    onPlaced?.(ticketId, false);
  };

  if (placement) {
    return (
      <div className="mt-3 rounded-inner bg-surface-2 px-3 py-2.5" aria-busy={busy}>
        <p data-testid="kalshi-placed" className="font-semibold text-text">{placedText(placement)}</p>
        {error && <p role="alert" className="mt-1 text-sm text-danger">{error}</p>}
        <button type="button" onClick={undo} disabled={busy} data-testid="kalshi-not-placed"
                className="tap text-sm font-semibold text-accent-ink">Not placed</button>
      </div>
    );
  }
  return (
    <div className="mt-3" data-testid="kalshi-panel">
      <LinkButton request={() => requestKalshiLink(ticketId)} initial={link} />
      <Checklist legs={legs} />
      {form ? (
        <PlaceForm ticketId={ticketId} onCancel={() => setForm(false)}
                   onSaved={(p) => { setPlacement(p); setForm(false); onPlaced?.(ticketId, true); }} />
      ) : (
        <button type="button" onClick={() => setForm(true)} data-testid="kalshi-placed-open"
                className="tap mt-2 text-sm font-semibold text-accent-ink">I placed this on Kalshi</button>
      )}
    </div>
  );
}
